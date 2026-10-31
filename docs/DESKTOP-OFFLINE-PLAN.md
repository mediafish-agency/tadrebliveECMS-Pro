# Desktop offline: the plan

The whole reception screen keeps working on a Windows PC with no internet, and everything it did reaches the server when the PC reconnects.
Status: **O0 half done (§8), nothing shipped.** Branch `desktop-offline`. The earlier plan for D2–D6 is on the owner's Linux PC and was not read when this was written; check it before O1.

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
- **Snapshot:** one file, replaced whole, read into memory: students and card codes, groups, enrollments and schedules, balances and installments, the book catalog and stock, treasuries and categories, the receipt's settings and logo, staff with their permissions and PIN verifiers. Downloaded with the PC token. A full download, because the API has no `updatedSince`.
- **Journal:** append-only, one record per operation, flushed to disk **before** a receipt prints. Nothing is ever edited in it, and sent records are only marked.
- **Encryption:** AES-GCM, with the key wrapped by DPAPI. This protects a copied file, but not against another program running as the same Windows user (README, the token).
- **Where:** `%USERPROFILE%\ECMS-Pro-Data`, so an MSIX uninstall does not delete unsent cash. **Only measured elevated so far:** O0 repeats it on a normal account. If it fails, the route changes before anything else is built.

## 4. Operations and what sync does
Each has a client UUID, the PC, the staff member, the local time and the clock's offset at the last sync. Sync goes one at a time, in order, and is safe to repeat: the UUID is the key.

| Operation | At sync | Goes to review when |
|---|---|---|
| Collect a payment | The official number; dated when taken; monthly charges and allocation **as of that date** (the API has no `asOf` today: add it) | The student is gone, the same payment looks doubled, or the amount no longer fits |
| Check-in, guest | Time from the operation, not from the server; `session_not_today` lifted for this path; the session created if the server has none | The student left the group. A per-session charge applies as of that date |
| Marks, exam results | Applied unless the server's value changed after the operation | The server's value is newer |
| Open and close a shift | Sent as a past shift with its own times and declared cash. Its cash is bound to it directly, never to whatever is open at sync | Another shift overlaps on that drawer |
| Book sale, delivery | Through the keyed checkout, with the offline slip's number linked | Stock is short. The sale stands, because the book left |
| Expense, income, transfer | Through the keyed documents, with attachments uploaded after | The period is locked (`acc_period_locked`) |

**The rule for refusals:** money and goods already moved at the desk, so sync never discards. A refusal goes to a new review list for a manager, with what was printed. Sync accepts operations from a center in `read_only` too: they record what happened, and a block must not lose them. The review list is open to `payment:collect`'s managers; the exact permission is decided in O4.

**What the offline screen does not do:** card payments through a terminal, anything that needs the bank, messages (they go after sync), and refunds or voids (they are not on the reception screen today).

## 5. Security
- PC approval starts to matter: only an approved PC gets a snapshot or may send operations. Revoking stops both, and unsent work on that PC goes to review.
- The **center's epoch** goes up on a center reset. A snapshot and its operations carry it, and an older epoch is refused as a whole and kept for review: ids restart after a reset, so an operation could otherwise hit the wrong student.
- **PIN:** 4–6 digits, set online, one per staff member. The verifier is slow (scrypt) and salted, with a local lockout. A PIN is weak against someone who has the decrypted file: this attributes work and does not protect the data on its own.
- A PC token can record money coming in, but cannot read anything beyond the snapshot. Every operation is audited with its device. `audit_log` has no device column today: add one.
- The offline page gets only the IPC commands it needs. `scripts/test/desktop-picker.spec.ts` pins the list, and it changes on purpose in the same commit.

## 6. What the owner accepted, and what the screen must say
- **No time limit:** the screen never blocks. It always shows "data as of" and the unsent count, and the warning grows with age: amber after 1 day, red after 3.
- **A staff member removed online** can go on working offline on a PC that has not synced. Sync flags those operations for review.
- **Two PCs offline** can both collect from one student. Both stand, and both go to review. PCs do not talk to each other in this design.
- **A false absence message** is still possible if a teacher saves a sheet online while reception's check-in is unsent.
- **A lost or wiped PC** loses what it has not sent, so the unsent count stays on screen. Nothing outside the PC holds it.
- **Year end:** cash taken on 31 December and sent in January needs the official number of its own year; check `db/sequences.ts` in O1.
- **Accounting locks** cannot see unsent cash. Locking a period while PCs are offline moves their documents to review or to the first open day, as today.
- **The temporary number on paper:** the repo holds no legal rule about receipt numbers. The owner checks with their accountant.

## 7. Order of work
Each step ends with its tests passing, and each step can stop without harming D1 or what is live.

| Step | What | Done when |
|---|---|---|
| **O0 spike** | The real `features/pos` page as a bundled page under the shell's CSP and `freezePrototype`, answering from a fake local API; the data folder on a normal Windows account, NSIS and MSIX | The page runs, scans and prints with the cable out, or the design changes here |
| **O1 server** | Epoch; snapshot route; operations route with UUIDs; `asOf`; client time for check-in; past shifts; device in the audit log; staff PINs; review tables; tenant migration, expand-only | Integration tests, including replay of every operation |
| **O2 local store** | Snapshot download, journal, encryption, IPC | Rust tests; a kill during a write loses nothing |
| **O3 offline screen** | The API layer for every call the reception screen makes; switching between online and offline; PIN sign-in; offline receipt | e2e against the fake store |
| **O4 sync and review** | Sending, retrying, and the manager's review page, in Arabic and English | Every row of §4's table has a test |
| **O5 real PC** | Cable pulled through a whole day: payments, shifts, books; duplicates; two PCs; an uninstall with work queued; a real thermal printer | The owner's checklist |

Server changes deploy only with the owner's OK, as in `docs/OPS.md` §20.7. A desktop release goes through the Store (§20.8).

## 8. O0 results (2026-10-31): the page half
**The design holds: the real `PosPage` runs as a bundled page with no network, once the shell's CSP allows inline styles.** The shell itself has not run it.

**How to repeat:** `npm run build:offline -w @ecms/web`, then `npx playwright test --project=chromium e2e/desktop-offline-pos.spec.ts`. The spec serves `apps/web/dist/offline` from a sub-folder, with the CSP read from `tauri.conf.json`, `Object.freeze(Object.prototype)` injected first, and every other origin aborted. It runs on the installed Edge, the engine family of WebView2. The code is in `apps/web/src/offline`: `LocalApi` is the seam, and `FakeLocalApi` is canned data until the IPC layer replaces it.

**Proved (2 tests, also 3 repeats each):**
- The page opens in Arabic, right to left, with the real texts, the bundled font and icons, and no request for `/api` or `/i18n`, no `fetch`, and no other origin.
- A require-shift banner, then opening a shift through its dialog.
- A keyboard burst through `ScanRouter` opens the student's card, on the frozen prototype.
- «تحصيل وطباعة»: one payment and exactly one `window.print` (stubbed), with the receipt in the print slot under print media.
- A check-in. No console error and no CSP violation at the end.
- The production web build still passes, with its budgets unchanged. The offline code has its own `tsconfig.offline.json` and is excluded from `tsconfig.app.json`.

**What the shell's CSP broke:** only `style-src`.
- Under `style-src 'self'`, Angular's and Taiga's run-time styles are refused. Nothing else is: `connect-src` refuses nothing because nothing fetches (the texts are compiled into the bundle), and icons load as CSS masks under `img-src 'self'`.
- **The fix:** `style-src 'self' 'unsafe-inline'`. `script-src` stays `'self'`. A `CSP_NONCE` was tried and is not enough: inline styles without a nonce were still refused.
- `tauri.conf.json`'s CSP covers every bundled page, so the picker gets this too. Those pages load no remote content, and `img-src` and `connect-src` stay closed. **The change is not made yet:** it goes in with O3.
- `base-uri 'none'` forbids `<base>`: the page has none, uses a hash route, and sets `APP_BASE_HREF` itself.

**Not proved:**
- **The real shell and WebView2 have not run this page.** Also untested: Tauri's own CSP changes (from memory, not checked: it can add nonces or hashes to a directive, and a browser then ignores `'unsafe-inline'`; if so, `dangerousDisableAssetCspModification` covers `style-src`), the `tauri.localhost` origin, and IPC.
- **The data folder on a normal Windows account, NSIS and MSIX: still open.** It is the other half of O0.
- A real print, a real scanner (synthetic key events here), English, and every other part of the screen (`O3` below).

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
