# Desktop offline: the plan

The whole reception screen keeps working on a Windows PC with no internet, and everything it did reaches the server when the PC reconnects.
Status: **O0 half done (§8). O1 built, and the findings of its independent reviews fixed with tests (§9); the latest fixes have not been reviewed again. O2 to O5 have not started, so no PC has ever sent an operation. Nothing is deployed.** Branch `desktop-offline`. The earlier plan for D2–D6 is on the owner's Linux PC and was never read: the owner chose to go on without it (2026-10-31).

## 1. The owner's decisions (2026-10-31)
| Question | Decision | What it costs |
|---|---|---|
| Scope | The **whole reception screen**: students, money, attendance, marks, exams, books, shifts, expenses | More conflicts than a cash-and-attendance release: stock, shifts and accounting documents |
| Receipt number | **Temporary, then official:** the paper says `OFF-<device>-<seq>`, and sync assigns the official number and links the two | The paper's number differs from the system's until someone looks it up |
| Who is working | **An approved PC plus a staff PIN** | PINs and a local verifier to build and protect |
| Time limit | **None:** the screen never stops for being old | Balances, stock and permissions can be very stale; see §6 |

## 2. Why the real screen is bundled into the app
What exists, and what blocks the simple routes:
- The SPA cannot start offline: `index.html`, `boot/*.js`, i18n and icons are `no-cache`, and a failed refresh signs the user out (`api.interceptor.ts:64-67`).
- A service worker would sit over the whole center origin: the center's site, `/portal`, `/r`, `/s` and `/api`. The SPA's CSP also has `connect-src 'self'`, so its pages cannot reach the shell, and the shell's rule is that center pages get no IPC.
- A separate small screen would mean writing the reception screen twice.

**The design:** build the existing reception feature (`features/pos`) a second time as a page bundled in `apps/desktop/ui`, where IPC is already allowed. It uses the same components, with one difference: its API layer answers from the local store through IPC. The center's live pages keep having no IPC, and the center origin gets no service worker.

```
online:   center page (no IPC)  ──https──▶  API
offline:  bundled reception page ──IPC──▶  Rust: snapshot + journal  ──https (PC token), later──▶  API
```

**The cost:** the offline screen is frozen at the app's version, and changing it needs a Store update. So every operation carries a schema version, and the server keeps accepting old ones.

## 3. Local data
Rust owns it, and center pages never see it.
- **Snapshot:** one file, replaced whole, read into memory: students and card codes, groups, enrollments and schedules, balances and installments, the book catalog and stock, treasuries and categories, the receipt's settings and logo, the shifts open now, staff with their permissions and a check of each PIN (§5). An `attendance` PC gets names, codes, groups, sessions and today's marks only. Downloaded with the PC token. A full download, because the API has no `updatedSince`.
- **Journal:** append-only, one record per operation, flushed to disk **before** a receipt prints. Nothing is ever edited in it, and sent records are only marked.
- **Encryption:** AES-GCM, with the key wrapped by DPAPI. This protects a copied file, but not against another program running as the same Windows user (README, the token).
- **Where:** `%USERPROFILE%\ECMS-Pro-Data`, so an MSIX uninstall does not delete unsent cash. Measured on a normal account in O0 (§8).

## 4. Operations and what sync does
Each has a client UUID, the PC, the staff member, the local time and the clock's offset at the last sync. Sync goes one at a time, in order, and is safe to repeat: the UUID is the key.

| Operation | At sync | Goes to review when |
|---|---|---|
| Collect a payment | The official number of the year it happened; dated when taken; monthly charges and allocation as of that date. An allocation the server can no longer honour falls back to oldest first, flagged | The student is gone. A doubled payment stands and is flagged |
| Check-in, guest | Time from the operation, not from the server; `session_not_today` lifted for this path; the session created if the server has none | The student left the group. A per-session charge applies as of that date |
| Marks, exam results | Applied unless the server's value changed after the operation | The server's value is newer |
| Open and close a shift | **A drawer is one box of cash, and one shift is open on it at a time.** A shift open when the internet drops simply continues: nobody counts or opens anything. The PC names it (`shiftId`, from the snapshot), and cash naming no shift goes to its user's open shift, as online. Its close, offline or online, is the normal close. A shift the PC opens on a free drawer is sent as a past shift with its own times and declared cash, and its cash is bound to it directly, never to whatever is open at sync; a float that differs posts nothing, and is flagged with the amount. A `shift.open` from an old snapshot, finding the drawer's shift already open, makes no shift: it joins that one, whoever's it is, flagged, with its declared float kept for the manager. Its close closes that shift | A close waits for its shift's operations, however they name it, and for what names no shift but lands in it. Cash waits for its shift's opening. A closed shift never receives cash, named or by its window. A `shift.open` inside the window of a shift since closed waits for a manager: its cash may already sit in that count as a variance |
| Book sale, delivery | Through the keyed checkout, with the offline slip's number linked. A sale applies at the paper's price, and short stock goes negative: both stand, flagged, because the book left | A delivery whose order was cancelled or changed |
| Expense, income, transfer | Through the keyed documents, with attachments uploaded after. An expense never approves itself: it stays `pending`, its cash the recorder's advance. In a locked period the date stays and the entry moves to the first open day, flagged | A transfer, and a withdrawal to the owner, always wait for a manager |

**The rule for refusals:** money and goods already moved at the desk, so sync never discards. A refusal goes to a new review list for a manager, with what was printed. A manager applies in the PC's order (`offline_out_of_order`, and each row shows what it waits for), and what waited for a shift goes through by itself once that shift is settled. Sync accepts operations from a center in `read_only` too: they record what happened, and a block must not lose them. The review list is `pc:manage`: the owner and the admin, who already decide which PCs exist (§9).

**The manager's two ways out for money, and which to use:** «تطبيق» with a corrected body fixes what the PC sent (a student who is gone, a wrong delivery, a treasury to name), through the same handler in the same shift, date and device. «إغلاق» means the cash has no document: its shift's close posts the difference to 5209 once, and that stands. **Dismissing is never a step before re-entering:** a document entered online after a dismissal counts that cash twice (§9).

**What the PC must do (O2, O4):**
- **When the connection returns, it sends everything before the online page comes back.** Opening or closing a shift online with unsent work counts cash twice: the online count already holds that cash, so the close books it as a variance, and then the operations arrive and book it again. No server check can tell this from a real surplus.
- **A second PC on the same drawer needs a drawer of its own**, or it risks exactly this double count. PCs do not talk to each other (§6), so the server sees two shifts on one box and can only flag them.

**What the offline screen does not do:** card payments through a terminal, anything that needs the bank, messages (they go after sync), and refunds or voids (they are not on the reception screen today).

## 5. Security
- PC approval starts to matter: only an approved PC gets a snapshot or may send operations. Revoking stops the snapshot at once. A revoked PC's operations are kept for review up to 500 open rows, whatever their reason, and past that the call is refused (403) and nothing more is kept, so a stolen token cannot fill the list. **The PC keeps its journal:** nothing is lost on the PC. **What it left on the server stays with a manager:** nothing kept reaches the books until a manager applies it, and approving the PC again re-sends none of it, because a replay only answers from its row. Approval only lets through what the server never kept.
- A UUID sent again with a new body is a row of its own that never runs (`uuid_body_mismatch`), from any PC, up to 10 per UUID. Past that the PC is told (`uuid_conflicts_full`), nothing more is kept, and the rest of its batch goes on.
- An `attendance` PC gets attendance data only and may send only attendance operations. Anything else goes to review.
- The **center's epoch** is new whenever the database is: a random UUID made by the migration. Inside one database it guards a snapshot and its operations, and another epoch is kept for review and never applied. **A real center reset is not that case:** it rebuilds the database, so `pc_devices` is gone, the PC's token answers 401, and **the server keeps nothing of what that PC sends.** The epoch check only catches a PC whose token still works.
- **After a 401, the PC must** (O2, O4): keep its journal untouched, keep showing the unsent count, stop sending, and ask for approval again. **Unsent work from before a reset cannot apply:** its ids name records that no longer exist, so after approval the journal shows it to a manager as a read-only list with what was printed, and they record it by hand. Only a backup or that list holds it. A wiped PC loses it.
- **PIN:** 4–6 digits, set online, one per staff member; a manager cannot set or clear an owner's. The server stores a scrypt key, and the snapshot carries only a check of it, with a local lockout on the PC.
- **Proof of who worked:** each operation carries an HMAC with that key over its UUID and hash. The app gets the key from the PIN at sign-in and holds it only while someone is signed in. The server only compares an HMAC, so a client cannot make it burn scrypt. No PIN, no proof or a wrong one goes to review (`attribution_failed`); so does honest work signed with a PIN that was changed since, for a manager to apply. The proof is read before anything else about the operation, and the result is on every row kept (`attribution`), so a forged operation that is also from a revoked PC or a clock far ahead still says so, and the manager's «تطبيق» carries it on the row. Rows that can never apply keep their own reason and say it in that field.
  - **What this stops:** a stolen device token alone can no longer act in anyone's name, the owner's included.
  - **What it does not stop:** someone with the token **and** the snapshot, which that token can download, can guess a 4–6 digit PIN offline, in about a day at most on one ordinary PC (a million tries at this scrypt cost), and act in that person's name. This raises the bar; it does not close the door. Revoking the PC is what closes it. **Money going out always waits for a manager** whatever the proof says (§4), so the damage is false records of money coming in, marks and shifts, and every one names its device in the audit log.
- The offline page gets only the IPC commands it needs. `scripts/test/desktop-picker.spec.ts` pins the list, and it changes on purpose in the same commit.

## 6. What the owner accepted, and what the screen must say
- **No time limit:** the screen never blocks. It always shows "data as of" and the unsent count, and the warning grows with age: amber after 1 day, red after 3.
- **A staff member removed online** can go on working offline on a PC that has not synced. Sync sends those operations to review.
- **Two PCs offline** can both collect from one student. Both stand, and both go to review. PCs do not talk to each other in this design.
- **A false absence message** is still possible if a teacher saves a sheet online while reception's check-in is unsent.
- **A lost or wiped PC** loses what it has not sent, so the unsent count stays on screen. Nothing outside the PC holds it.
- **Year end:** cash taken on 31 December and sent in January takes the official number of its own year, as do its shift and documents (`db/sequences.ts`).
- **Accounting locks** cannot see unsent cash. Locking a period while PCs are offline moves the entries of their documents, payments and sales to the first open day, flagged, with their own date kept.
- **The temporary number on paper is the owner's legal question.** The repo holds no legal rule about receipt numbers, and nothing here settles it: the owner has to check with their accountant before this ships.

## 7. Order of work
Each step ends with its tests passing, and each step can stop without harming D1 or what is live.

| Step | What | Done when |
|---|---|---|
| **O0 spike** | The real `features/pos` page as a bundled page under the shell's CSP and `freezePrototype`, answering from a fake local API; the data folder on a normal Windows account, NSIS and MSIX | The page runs, scans and prints with the cable out, or the design changes here |
| **O1 server** | Epoch; snapshot route; operations route with UUIDs; `asOf`; client time for check-in; past shifts; device in the audit log; staff PINs; review tables; tenant migration, expand-only | Integration tests, including replay of every operation |
| **O2 local store** | Snapshot download, journal, encryption, IPC | Rust tests; a kill during a write loses nothing |
| **O3 offline screen** | The API layer for every call the reception screen makes; switching between online and offline; PIN sign-in; offline receipt | e2e against the fake store |
| **O4 sync and review** | Sending, retrying, and the manager's review page, in Arabic and English. Everything is sent before the online page comes back (§4) | Every row of §4's table has a test |
| **O5 real PC** | Cable pulled through a whole day: payments, shifts, books; duplicates; two PCs; an uninstall with work queued; a real thermal printer | The owner's checklist |

Server changes deploy only with the owner's OK, as in `docs/OPS.md` §20.7. A desktop release goes through the Store (§20.8).

## 8. O0 results (2026-10-31)
**The design holds: the real `PosPage` runs in the real shell on WebView2 with no network, and the data folder survives on a normal account. One defect is open: some bundled images do not load in the shell (below).**

### The shell half: real WebView2 on a CI runner
Runs `41213405683` (`86f48776`) and `41216348965` (`dbe43276`), `spike: true`, read from `results.json`. Both gave the same results. A third, `41219066799`, was started by mistake on the same commit and cancelled at once; it shows nothing. It was the last run this step had, so the defect's cause is still open.

**How it works:** `ecms-pro --ci-selftest <out> --printer <name> --reception` (the `ci-selftest` feature only) opens `reception/index.html` in a real window. A CI driver in the page (`apps/web/src/offline/selftest-driver.ts`) walks the screen and reports through `window.open`, which `ci_selftest.rs` records and denies, so no script is injected and the page uses no IPC. `scripts/desktop-reception-page.mjs` copies the build to `apps/desktop/ui/reception`, which is generated and not committed. Only the spike job does this, so a normal build has no such page: its setup stayed about 4.6 MB, against the spike's 6.5 MB with every icon.

**Proved in the shell:**
- The page loaded from `http://tauri.localhost/reception/index.html` (HTTP 200) with `Object.prototype` frozen, in Arabic and right to left, with the real texts, its font and its styles.
- All 5 steps passed: opening a shift, a scan finding the student, collecting cash, the receipt in the print slot, a check-in. No CSP violation and no console error in the flow, and no off-origin resource, with Chromium pointed at a dead proxy.
- **One print:** one ask reached the shell, the native call ended `Done`, and Windows logged one job (event 307, 1 page) on its own printer. The PDF shows the right number, student, amount and Arabic layout.
- **The CSP as the browser enforced it:** `style-src 'self' 'unsafe-inline'` unchanged, and `connect-src ipc: http://ipc.localhost`. `script-src` is `'self'` plus Tauri's own 18 `sha256` hashes: an inline script was still refused, an external `fetch` was refused, and an inline `<style>` applied.
- **Tauri's CSP handling, from the pinned source (`tauri-codegen` 2.7.1, `tauri` 2.12.1):** a nonce joins `style-src` only for a `<style>` tag in a bundled HTML file, and a nonce would make the browser ignore `'unsafe-inline'`. No page has one, so **`dangerousDisableAssetCspModification` is not needed.** `scripts/test/desktop-picker.spec.ts` pins this. The CSP change is now made and covers the picker too.
- The spike's other checks came out as before: installer names, update, uninstall, a signed rename, WebView2's install, printing, MSIX, the signing wiring.

**The data folder on a normal account:** a throwaway standard user (not an administrator, medium integrity, started with `Start-Process -Credential`) ran the exe and a sideloaded MSIX.
| Where | The exe | MSIX, before uninstall | MSIX, after uninstall |
|---|---|---|---|
| `%USERPROFILE%\ECMS-Pro-Data` | written | **written, seen from outside** | **survives** |
| `%ProgramData%\ECMS-Pro` | written | written, seen from outside | survives |
| AppData, local and roaming | written | inside the package | deleted |

So §3's folder holds, and DPAPI round-trips in both. The wrapper's own exit code came back empty, but its results file is complete. This is Windows Server 2025 and a test-signed package: the Store's own handling is still untested.

**The open defect: some bundled files fail as images in the shell.** The receipt printed with a broken `tadreb.live` mark.
- `brand/tadreb-live.png` was `complete` with `naturalWidth` 0 at print time, and a fresh `new Image()` of it, away from any print, also failed. So printing is not the cause.
- `assets/taiga-ui/icons/check.svg` failed the same way; `brand/mark.svg` loaded. All three load in Edge from the same build.
- No CSP violation came with these failures. **The cause is not known.** Not yet ruled out: something after the first `window.open` breaking later requests, the dead proxy, the `reception/` path, and how those files were embedded.
- **It could also mean icons are missing on the screen:** they load as CSS masks, and no screenshot of the screen in the shell was taken. Nothing here proves the screen's icons draw.
- A diagnostic was written but never ran: the same probes before the first report, a pass with no proxy, and `asset_resolver()` for what the app embeds. It is not committed. **Do this first in O3.**

**Not proved in the shell:**
- A real thermal printer, its paper width and its cut. The PDF driver prints on its own page size.
- A real scanner: these are synthetic key events. English, and every other part of the screen.
- The bundled page's print route: the self-test's window answers the ask itself with the same native call. The real guard (`nav::is_print_request`) only accepts the center's page, so O3 still needs its own IPC call.
- IPC itself: the page uses none yet, and its window has no capability.
- The page inside an MSIX: the reception pass ran from the NSIS install, elevated, on Windows Server 2025.
- A real outage: a dead proxy is not a pulled cable. That is O5.

### The page half: installed Edge
**How to repeat:** `npm run build:offline -w @ecms/web`, then `npx playwright test --project=chromium e2e/desktop-offline-pos.spec.ts`. The spec serves `apps/web/dist/offline` from a sub-folder, with the CSP read from `tauri.conf.json`, `Object.freeze(Object.prototype)` injected first, and every other origin aborted. It runs on the installed Edge, the engine family of WebView2. The code is in `apps/web/src/offline`: `LocalApi` is the seam, and `FakeLocalApi` is canned data until the IPC layer replaces it.

`npm run build:offline:selftest -w @ecms/web` adds a third test, of the shell's driver.

**Proved (also 3 repeats each, before the driver's test was added):**
- The page opens in Arabic, right to left, with the real texts, the bundled font and icons, and no request for `/api` or `/i18n`, no `fetch`, and no other origin.
- A require-shift banner, then opening a shift through its dialog.
- A keyboard burst through `ScanRouter` opens the student's card, on the frozen prototype.
- «تحصيل وطباعة»: one payment and exactly one `window.print` (stubbed), with the receipt in the print slot under print media.
- A check-in. No console error and no CSP violation at the end.
- The production web build still passes, with its budgets unchanged. The offline code has its own `tsconfig.offline.json` and is excluded from `tsconfig.app.json`.

**What the shell's CSP broke:** only `style-src`.
- Under `style-src 'self'`, Angular's and Taiga's run-time styles are refused. Nothing else is: `connect-src` refuses nothing because nothing fetches (the texts are compiled into the bundle), and icons load as CSS masks under `img-src 'self'`.
- **The fix:** `style-src 'self' 'unsafe-inline'`. `script-src` stays `'self'`. A `CSP_NONCE` was tried and is not enough: inline styles without a nonce were still refused.
- `tauri.conf.json`'s CSP covers every bundled page, so the picker gets this too. Those pages load no remote content, and `img-src` and `connect-src` stay closed.
- `base-uri 'none'` forbids `<base>`: the page has none, uses a hash route, and sets `APP_BASE_HREF` itself.

**What `PosPage` drags in that needs a real answer:**
| What | Now in the spike | Later |
|---|---|---|
| `AuthService` | `user` set to a canned user; no guard runs | O3's PIN sign-in; `logout()` posts to the API and goes to `/login`, which does not exist here |
| `AppContext` | `boot` set to canned data | The center's name, logo and flags from the snapshot |
| `Router` | One hash route | «الرجوع إلى النظام» (`back()`) must return to the live center through the shell |
| `TourService` | Its chunk ships. No tour starts under automation, so this run proves nothing about it | Turn tours off offline, or answer `API.onboarding` |
| `UserPrefs` | Not called in this flow | `PATCH settings/me` has no answer; keep it local |
| Printing | `window.print` stubbed | `desktopPrintsNatively` needs the `np/1` user agent, and `nav.rs` honours `/__ecms_desktop/print` only on the center's page: the bundled page needs its own IPC call |
| `localStorage` (inference) | Fresh | The bundled page has another origin than the center, so this desk's settings (paper, beep, scan gap) and preferences do not carry over |
| Receipt QR | Printed from the canned link | Unsynced, the link leads nowhere: leave it off, and add «إيصال دون اتصال» |

**The reception screen's calls the fake does not answer yet (O3):** the day's summary, closing a shift and its report, cash options, expenses, income, transfers, attachments and vouchers, the guest check, the day's sessions, marks, exam results, the book catalog, a student's books, checkout, delivery and the slip, and the name search (`RecordPicker`). An unanswered call logs a console error and answers 501, so a test can't pass over one.

**Size:** JS and CSS 1.84 MB, of which 1.29 MB loads at start (259 kB compressed), plus fonts 124 kB. Taiga's icons are the problem: 4,080 files, 8.3 MB, of which the screen uses only a small part. **O3 ships a list of the icons it uses.** The whole folder is about 1.03 MB gzipped, or 0.63 MB without the icons.

**Tooling:** the Angular CLI refuses Node below 22.22.3 (`.nvmrc`). This PC has 22.22.2, so the runs here used a checksum-verified portable 22.22.3 from the session's scratch folder, with nothing installed.

## 9. O1 results (2026-10-31): the server
**Built on `desktop-offline`, not deployed.** Tenant migration 0028 (expand-only), `modules/offline/`, contracts in `@ecms/shared` `desktop-offline.ts` and `docs/CONTRACTS.md` «Desktop offline». The ordinary services take the operation's date, time and shift from `ReqCtx.offline`, so there is no second copy of any money rule.

**§4, row by row:**

| Operation | Done | How it behaved under test |
|---|---|---|
| Collect a payment | Yes | The official number of the year it happened, its date, charges and allocation as of that date, cash in its own shift, the paper's number and the PC on the receipt |
| Check-in, guest | Yes | The operation's time decides late, and a session the server never generated is made. A guest without confirmation goes to review |
| Marks, exam results | Yes | Applied, unless the server's value is newer: review |
| Open and close a shift | Yes | A shift open on the server continues, by `shiftId` or by its user's open shift: the drawer's ledger equals what is in it, and 5209 has nothing. On a free drawer: a new state, `offline`, outside the open-shift rules, and its cash is bound to it however late it arrives |
| Book sale, delivery | Yes | Short stock: the sale stands, the stock goes negative, a manager is told. A changed price applies at the paper's, flagged (the operation must carry `prices`). A walk-in sale and its cost of goods take the day it happened |
| Expense, income, transfer | Yes, no attachments | An expense stays `pending`. A transfer or a withdrawal to the owner waits for a manager. A locked period keeps the date and moves the entry, flagged. **Attachments are not in this step:** the document goes without, and the upload waits for O4 |

**Decisions the owner may want to look at:**
- **A suspended center:** the operations route alone passes its gate. They are recorded as `held`, not applied, and nothing touches its books. They apply in order at the first call after it returns, or when a manager opens the list. The snapshot stays closed (423).
- **A read-only or `billing_only` center:** operations apply, because they record what already happened.
- **The clock:** a time up to 5 minutes ahead of the server is taken as now. More than that goes to review, as the online rule refuses a future date. There is no lower limit, by the owner's decision.
- **Who may review:** `pc:manage`. A manager's «تطبيق» goes past the staff checks, with the staff member still named on the paper. It cannot lift another epoch or a second body under one UUID. It may carry a corrected body of the same kind, checked by that kind's schema: the PC's body stays on the row beside it, the row is flagged `manager_edited`, the audit log holds both, and a failed proof does not stop it, because the manager's approval is the authority. It stays in the operation's shift: naming another is refused.
- **Possible duplicates:** a payment is flagged when the same student has another payment that day from a different PC, or of the same amount from anywhere. Both stand.
- **The year end:** a number of a year the counter has left comes after that year's highest on record, on every yearly counter an operation can reach. That series stays without gaps and today's counter does not move. A yearly counter with no table to read from fails rather than rewinds.
- **A shift overlap:** a `shift.open` with a shift already open on its drawer, opened at or before it, joins that shift (§4). One that began before an online shift opened, or beside another PC's offline shift, still applies and is flagged, rather than leaving its cash without a shift. One inside a shift since closed waits for a manager, whose «تطبيق» is flagged.
- **Cash whose shift is in review:** it waits with it, and nothing posts. If a manager dismisses the shift, the cash goes to the method's treasury, flagged `shift_missing`. Cash naming a shift nobody has heard of waits for a manager too.
- **A manager's fallback:** a cash document with no shift left to bind goes to the method's treasury or the one it names, flagged `shift_missing`, even where the center requires a shift. A hand-over in or out has no treasury of its own to fall back on, so it stays in review (`offline_treasury_required`) until a corrected body names one.
- **A transfer a manager applies from or to a shift's drawer** is that shift's document, in its close's expected once. While it waits it holds that shift's close, whether it names the shift or not, as long as it happened inside the shift's window.
- **The review's change the owner should know about: money going out now always waits.** Your earlier choice was the whole reception screen, and this narrows what it does by itself: an offline expense stays `pending` until someone approves it, whoever recorded it, and a transfer or a withdrawal to the owner posts only after a manager applies it. A hand-over to the main treasury applies as before. The cash at the desk is unaffected; only the books wait.
- **A failure that would repeat** goes to review with its code. Only a passing failure (a deadlock, a lost connection, a 503) answers `retry`. Otherwise one bad operation would hold up a PC's cash records for ever.

**Limits to know:**
- **Someone with the token and the snapshot can guess a PIN** (§5). The proof raises the bar and does not close it.
- **An owner's own offline expense needs a second approver.** `approveExpense` refuses one's own (`acc_self_approval`), so a center with one approver holds it as the owner's advance until it is voided. The owner should decide if that is acceptable.
- **A float that differs at sync stays in the drawer's balance.** It is flagged with the amount and posts nothing: if the gap was real, a manager corrects it with a journal entry. With an online entry inside the shift's window, the close's variance does correct it, once, and the drawer equals what was counted.
- **An entry the sweep posts later** (a posting that failed in its operation's transaction) has no device mark, so a shift that opened offline and is still running then counts it in its expected cash. Rare, and it shows as a variance on that shift.
- **What an open shift's close corrects, and what it cannot.** Its expected cash is the drawer's ledger, so whatever a PC posted while it was open is corrected by its count, and the drawer ends equal to it. But **a shift closed online with unsent work counted that cash already:** the operations then find it closed (`shift_closed`). Applying them puts the cash in the treasury as well, with the surplus still in 5209, and a manager corrects that with a journal entry. The same goes for an offline shift that ended before an online shift opened and closed, which nothing on the server can connect. This is why the PC must send first (§4).
- **A transfer between two drawers both in unclosed shifts** is one document with one shift: the side it leaves. The other shift's close sees it as a variance. Rare; a manager corrects it with a journal entry.
- **Another online shift cannot be held.** A transfer or cash waiting in review holds an offline close, but a close made on the online page goes ahead, with the result above.
- **What still cannot apply**, each kept in review with its reason:
  - By design, never appliable: another epoch, a second body under one UUID, a shape this server cannot read.
  - A delivery whose order was cancelled or whose total changed (`inv_order_state`, `inv_price_changed`), and a reservation no longer there.
  - A sale with no `prices` on the operation, or whose paper total does not add up (`inv_price_changed`). The app must send `prices` (O3).
  - A free copy already given (`inv_free_given`), a student gone (`student_not_found`), a mark out of range (`out_of_range`), a guest with no confirmation (`guest_unconfirmed`).
  - **The way to record that money: «تطبيق» with a corrected body** (§4). It goes in through the same handler, in the shift, date and device it happened in, so the shift's close counts it once.
  - **Do not re-enter it online and dismiss.** The re-entry goes to today's shift or the treasury, and the offline shift's close posts the same cash as a variance: counted twice. A dismissal, which always needs a note, means the cash has no document, and the close's entry to 5209 stands. **If a dismissal was truly followed by a real document, correct it with a journal entry** (Dr 5209 / Cr the treasury that holds the document).
- **`created_at`:** a synced receipt and expense carry when they happened, so the shift's report, the day's summary and the daily expense limit see them on their own day. Income and transfers still carry the time they were sent, which shows only as the time on their line in their own shift's report.
- **An offline shift stays `offline` until its `shift.close` arrives, or a manager closes it.** If a PC is lost mid-shift, or a manager dismissed its close, the online close takes that state from a user with `acc:journal`, by what is counted then. A close arriving later finds it closed. The online screen's shift chip still needs checking against this state in O4.
- **`offline_ops` keeps every body for good**, including student ids and amounts. Add it to `docs/PRIVACY.md` before release.
- **Offline, a national ID finds nobody:** the snapshot leaves it out on purpose.

**Tests:** `apps/api/test/desktop/offline-foundation.int.spec.ts`, `offline-snapshot.int.spec.ts`, `offline-ops.int.spec.ts`, `offline-review.int.spec.ts` (each finding of the independent review as its scenario): real Postgres over HTTP with the real guards. A real deadlock is tested: it answers `retry` with nothing recorded, and the operation applies once when sent again.

**Snapshot size, measured:** 2,003 students, 3,950 enrollments and 6,000 open charges: 1.79 MB of JSON, 100 KB gzipped. The seeded data had no generated sessions and few long notes, so a real center runs somewhat larger; the spec fails above 2 MB.
