# «ECMS Pro» store listings — claims, store forms and review notes (P8-R)

`ar.md` and `en.md` are the listing texts. This file is their evidence and everything else the stores ask for. **Rule
(docs/PHASE8-APPS-PLAN.md §6.6): every claim is true to the code; no testimonials, no counts, no prices.** A claim whose
code is not merged into the release build when the listing is submitted is **removed from both texts** first — the
«Status» column says what must be merged (on 2026-10-22, P8-M1 is built on `p8-mobile`; M2–M4 and the API WPs are in
progress). The lead checks this table at R3, before the first Play submission.

## Claims → code

| Claim (both languages) | Code | Status |
|---|---|---|
| Staff, guardians and students sign in to the same center, same account, same data | the app calls the center's own API (`@ecms/client`, P8-C); staff `/api/auth/mobile/*` (P8-A1), portal `/api/portal/auth/mobile/*` (P8-A2) | A1, A2 |
| Home: today's sessions and what needs attention | `features/staff/` dashboard on `API.dashboard` (plan §4.13) | M2 |
| Attendance: today's sessions, the sheet with large buttons | `features/staff/` attendance day + sheet (`AttendanceSheetState`, §4.13) | M2 |
| Check-in by scanning the card with the camera, QR or barcode | `core/platform/scanner.ts` (M1, ML Kit `QrCode` + `Code128`); S0 decoded the web's own Code128 and a receipt QR on the emulator; check-in mode in `features/staff/` | M1 ✓ (scanner), M2 (check-in) |
| Reception: find or scan, collect, share the receipt link or send it on WhatsApp | `features/staff/` POS + collect (`Idempotency-Key`) + receipt share (`publicUrl`, `wa.me`) (§4.13) | M2 |
| Students: search, card, call or WhatsApp the guardian | `features/staff/` students (§4.13) | M2 |
| Absence and fee reminders; chats when WhatsApp Business is on | `features/staff/` reminders, chat (`CHAT_PATHS`); the chat tab only while `boot.whatsapp.chat` (`shell/tab-registry.ts`, M1 ✓) | M2 |
| Notifications, push when on | `core/push/push.service.ts` (M1 ✓), `modules/push/**` (P8-A3), `apps.push` (platform setting) | M1 ✓, A3 |
| Each user sees only the screens their permissions allow | `shell/tab-registry.ts` — tabs from permissions, never role names (M1 ✓) | M1 ✓ |
| Sign in with mobile number + code, or with the center's sign-in link | `features/login/portal-login.form.ts`, `core/links/app-link.ts` (M1 ✓); the endpoints (A2) | M1 ✓, A2 |
| Per child: attendance, marks, results, exams, schedule, fees, receipts | `features/portal/` on the portal's student endpoints (§4.14) | M3 |
| Notifications for absences, published results and fees, quiet hours, adjustable | `PORTAL_PUSH_KINDS` + `DEFAULT_PORTAL_PUSH_PREFS` (`@ecms/shared` mobile.ts ✓), quiet hours 22:00–07:00 (`MOBILE_LIMITS`), A3's producers, M3's preferences screen | A3, M3 |
| Delete the portal account from the app | `PORTAL_APP_PATHS.erase` (A2's self-erase), M3's «حذف حسابي في البوابة» | A2, M3 |
| A tablet becomes a self check-in device | `features/kiosk/` (§4.15), `shell/kiosk-shell.page.ts` (M1 ✓) | M4 |
| Paired from an account made for it with a short-lived QR code | kiosk pairing: 10-minute single-use codes (A1), the web's pairing dialog (W), `MOBILE_PATHS.staff.pair` | A1, W, M4 |
| Left with a PIN chosen on the device | M4's exit PIN (6 digits, PBKDF2 in secure storage, §4.15) | M4 |
| Several centers in one app, switching without signing out | `core/slots/**` (up to 10 slots, `MOBILE_LIMITS.app`), `shell/slot-switcher.sheet.ts` (M1 ✓) | M1 ✓ |
| Optional fingerprint or face lock | `core/auth/app-lock.ts` (`@aparajita/capacitor-biometric-auth`; default off) (M1 ✓) | M1 ✓ |
| Arabic and English, dark mode | `core/i18n/transloco.ts`, `core/platform/theme.ts` (light / dark / system) (M1 ✓) | M1 ✓ |
| No payment in the app; the subscription is managed in the browser | D13; `billing_only` shows static text with no link (§4.13); no checkout path in `MOBILE_PATHS` | M2 (the static screen) |
| Add a center by its address, a QR code or a sign-in link | `core/slots/center-address.ts`, `features/picker/**`, `core/links/app-link.ts` (M1 ✓) | M1 ✓ |
| A center owner can find their centers with their mobile number | `features/picker/find-center.page.ts` (M1 ✓) + `/api/public/app/find-center/*` (A4; owners only without the directory) | M1 ✓, A4 |
| Version 1.0.0 | `apps/mobile/package.json` `version` (scripts/mobile/version.mjs) | M1 ✓ |

## Lengths (counted on the texts as pasted: the full description without the Markdown `**`)

| Field | Limit | Arabic | English |
|---|---|---|---|
| Name | 30 | 8 | 8 |
| iOS subtitle | 30 | 23 | 25 |
| Play short description | 80 | 72 | 80 |
| Full description | 4,000 | ≈ 1,700 | ≈ 2,050 |
| iOS keywords (comma-separated, no spaces after commas) | 100 | 86 | 93 |

## Google Play — Data safety (both answers identical in AR / EN listings)
- **Collected:** name; phone number; "other info" (education records: attendance, marks, results; fees and receipts
  for guardians); device or other IDs (the app's device id per center, the FCM token).
- **Purposes:** app functionality; account management.
- **Shared:** no (Google Firebase Cloud Messaging and Apple Push Notification service act as service providers; they
  receive the device token, the notification kind and internal ids — never a name, a phone or an amount:
  `pushPrivacyViolations`, P8-A3's payload spec).
- **Encrypted in transit:** yes (https only; `allowMixedContent: false`). **Deletion:** yes — the portal's «حذف حسابي
  في البوابة» in the app, or the center for staff accounts.
- **No ads, no analytics, no crash SDK** (supply-chain row of §7).

## Apple — App Privacy
The same data types, **linked to the user, not used for tracking**; no App Tracking Transparency prompt.

## Rating and audience
- IARC questionnaire: users can communicate (staff ↔ guardians chat through WhatsApp Business); no user-generated
  public content, no purchases.
- Target audience **13+** (guardians and secondary-school students) — the owner's and the lawyer's decision (plan §11
  question 4); under-13s would bring the Families policy. iOS age rating 4+, not «Made for Kids».

## App Review notes (both stores)
- A staff account on the fictitious review center (owner item 9: `APP_REVIEW_TENANT`), its address and password in
  the review form.
- A portal test number with a fixed review code (`APP_REVIEW_PHONE` / `APP_REVIEW_CODE` in the API's env: honoured on
  that center only, logged, rate-limited, alerted).
- The self check-in device: on the web, the center's owner opens the kiosk user's form, whose devices panel shows a
  pairing QR code (P8-W); the tablet's app scans it (docs/MOBILE.md «Kiosk»). The exact labels are copied from W's
  screens before submission.
- **No payment happens in the app**: no checkout, link or price of the ECMS Pro subscription; a center whose
  subscription needs attention shows a static sentence pointing to the browser.

## Screenshots
Made by the Phase 7 pipeline (docs/SHOWCASE.md) on the fictitious «مركز النور التعليمي» (`alnour`), AR and EN, with the
app projects of `e2e/showcase/showcase.config.ts` (`app-iphone` 1320 × 2868, `app-ipad` 2064 × 2752, `app-android`
1080 × 2400, `app-android-tablet` 1600 × 2560). The captions are the last section of `ar.md` / `en.md`.
