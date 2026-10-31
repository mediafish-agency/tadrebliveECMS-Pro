# Desktop offline: the plan

The whole reception screen keeps working on a Windows PC with no internet, and everything it did reaches the server when the PC reconnects.
Status: **planned, nothing built.** Branch `desktop-offline`. The earlier plan for D2–D6 is on the owner's Linux PC and was not read when this was written; check it before O1.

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
