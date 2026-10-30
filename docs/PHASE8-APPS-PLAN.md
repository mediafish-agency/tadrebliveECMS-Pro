# ECMS Pro Phase 8: the mobile app «ECMS Pro» and the desktop app

> Status: **plan, awaiting the owner's approval** (written 2026-10-20 from int 477b0bc). The build starts **after cart
> payments go live** (`docs/CART-PAYMENTS-PLAN.md`). Step 0 re-checks every fact below against the HEAD of that day.
>
> Every Phase 8 work package builds against this file. Where this file and the code disagree, verify against the code
> and record the decision in `docs/CONTRACTS.md` «Phase 8».
>
> **Step 0 done (`p8-0`, 2026-10-21; cart payments live, Phase 9 P1 deployed with learning OFF):** the contract is
> `docs/CONTRACTS.md` «Phase 8 — step 0», the spike's result «Phase 8 — S0». The migrations are **tenant
> `0018_mobile_apps.sql` and platform `0016_mobile_apps.sql`**. Where this file and «Phase 8 — step 0» differ, the
> contract wins (every difference is listed under its «Deviations»; the edits below follow them).

## Owner decisions (binding, 2026-10-20)

- **One app, «ECMS Pro», with three roles:**
  - center staff: owner, admin, secretary, teacher, accountant, and the kiosk tablet;
  - guardian;
  - student.
- **Ionic + Capacitor.** The UI is designed for phones and built from Ionic components with the ECMS design tokens.
  Taiga is never used in the app, and the app never wraps the remote web app.
- **Desktop app:** update it and publish it, with auto-update, code signing and downloads on the site. The owner buys
  the Windows and Apple certificates.
- **Plan now; build after cart payments go live.**
- **Standing rules:**
  - every Arabic string is Egyptian MSA (`docs/ARABIC-STYLE.md`);
  - a backup before every deploy;
  - never build on the VPS;
  - the established process: a step-0 contract, then parallel work packages with exclusive file ownership, then
    integration, then QA and adversarial review, then rollout.
- **Phase 9 (the built-in LMS) is planned in parallel.** Its learners will use this app, so the app and the desktop
  shell carry seams for «learn» screens and a protected player with capture blocking. This plan does not design the LMS.

## 0. Facts that shape the design (verified in the code, 2026-10-20)

**Auth and sessions**

1. **Refresh works only through host-only cookies.**
   - Staff use `__Host-ecms_rt`: 30 days, sliding (`auth/auth.controller.ts`, `auth/cookies.ts`).
   - The portal uses `__Host-ecms_prt`: 60 days (`portal/auth/portal-auth.controller.ts`).
   - Every refresh, logout and portal-auth POST calls `assertSameOriginApiCall`, which wants `X-ECMS: 1` and an Origin
     equal to the Host. A Capacitor origin (`capacitor://localhost`, `https://localhost`) therefore always gets
     **403 `bad_origin`**. These endpoints stay as they are; the app gets its own body-token endpoints.
2. **The access tokens are bearer tokens:** HS256, 15 minutes (`auth/token.service.ts`). The staff token is
   `{sub, aud: t:<id>, ver}`; the portal token is `{sub, aud: p:<id>, ver, fam}` (`portal/portal-token.ts`). Bearer
   tokens suit native clients.
3. **`JwtAuthGuard` does not check the refresh family.** It checks the audience and the cached `token_version`
   (`auth/guards/jwt-auth.guard.ts`), so a revoked staff session keeps working for up to 15 minutes.
   `PortalAuthGuard` already checks the family on every call, against `portal_sessions`
   (`portal/portal-auth.guard.ts`).
4. **`RefreshTokens` can be reused as it is.** It runs over a `RefreshStore`, rotates tokens, revokes a family on
   reuse, has a 10 s grace (`REUSE_GRACE_MS`) and stamps families with the token_version (`auth/refresh-tokens.ts`).
   - `user_sessions` keeps the raw IP and user agent.
   - `portal_sessions` keeps a label and HMACs, with at most 5 families per identity (`portal/auth/sessions.ts`).
5. **The kiosk is a user, not a device.** It is a user whose only permission is `kiosk:checkin` (`isKioskOnly`,
   `packages/shared/src/pos.ts`). Today it signs in with a password in a browser, with no pairing and no device
   binding.

**Hosts and discovery**

6. **Portal login links use the request host.** `portal/auth/portal-staff.service.ts:86` builds them from
   `ctx().host`, so a link issued on a custom domain can never open the app. Receipts already use the primary domain
   (`modules/billing/receipt-link.ts`), and `slugHost()` exists in `cms/center/canonical.ts`.
7. **Boot has no `primaryHost`** (`auth/boot.controller.ts`, `BootResponse` in `packages/shared/src/api.ts`).
8. **Find-center is narrow.**
   - It serves owners only, by `tenants.owner_phone` (`commerce/signup/find-center.ts`).
   - It is `@SiteApi` and uses `assertSameSite`.
   - On the marketing host, Caddy lets only `/api/public/*` and `/api/boot` reach the API (Phase 7). App discovery
     therefore lives under `/api/public/app/*`.
9. **There is no CORS.** `core/http/app-setup.ts` only adds helmet, whose default `Cross-Origin-Resource-Policy:
   same-origin` blocks an app WebView's `<img>` of `/api/public/center-logo`. Chat media already sets CORP
   `same-origin` (`whatsapp/chat/chat-media.ts`). It is fetched as a blob in CORS mode, which CORP does not block;
   WebKit gets an e2e check for this.
10. **App Links need well-known files, and none exist.** `/.well-known/*` reaches ecms-site
    (`PLATFORM_SITE_PATHS` lists only `security.txt`). Center hosts send `/.well-known/*` to ecms-site under the
    `center_site` switch. The `/app` path is free on center hosts: custom pages live under `/p/*`
    (`packages/shared/src/site/paths.ts`).

**Limits, notifications and workers**

11. **Rate limits are counted per host + IP.**
    - The global limit is 300/min (`auth/guards/throttler.guard.ts`).
    - The portal OTP's IP share is 10 codes a day per center (`OTP_LIMITS.perIpPerDayPortal`,
      `commerce/otp/otp-policy.ts`).
    - The portal locks count per phone + IP (`portal/auth/limits.ts`, table `portal_auth_attempts.ip_hash`).

    Behind carrier NAT, these limits lock real guardians out.
12. **Notifications already have a push hook point.**
    - A notification stores its `kind` and `params`, and the client renders the text (`packages/shared/src/notifications.ts`).
    - The delivery statement returns the receipts (`modules/notifications/deliver.ts`, `bus.ts`); that is where push
      plugs in.
    - The SSE re-check accepts *any* live session of the user (`modules/notifications/stream-auth.ts`), so it is not
      device-aware.
    - Guardians have no notification model.
13. **The worker and secret patterns exist.**
    - Workers: `wa_outbox` + `wa-wake.ts` + `wa-drain.ts` + `wa-sweep.job.ts`.
    - Credentials: sealed `platform_secrets` (`core/crypto/secret-box.ts`, `commerce/settings/secrets.ts`).
    - Pilot switches: a `{allCenters, tenantIds}` platform setting per feature (`portal`, `whatsapp` in
      `packages/shared/src/platform-settings.ts`).

**Desktop**

14. **The desktop shell (v0.1.0) is outdated.**
    - `open_center` navigates to `https://<host>/` (`apps/desktop/src-tauri/src/lib.rs`, `open_center`). A center
      with a published site (demo) therefore opens its **public site**, not the staff app. `/admin` is the staff
      entry on every center host (SPA catch-all).
    - `center.rs` has `PLATFORM_HOST = "ecms.tadreb.live"`, which is now the marketing host. `BootBody` ignores
      `surface` and `consoleOrigin`.
    - `minimumSystemVersion` is 10.15.
    - `freezePrototype: true` runs on **every** page, center pages included (`tauri-2.12.1/src/manager/webview.rs`).
15. **Tauri 2.12 has the capture-blocking seam.** `WebviewWindowBuilder::content_protected(bool)` maps to
    `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` on Windows and `NSWindowSharingType::None` on macOS
    (`tao-0.37.1`). It also has `background_throttling(BackgroundThrottlingPolicy::Disabled)` on macOS 14+.
16. **Nothing has been published.**
    - `/downloads/*` is served on every host, and a missing `manifest.json` answers 204 (`deploy/caddy/files.caddy`).
    - `scripts/publish-desktop.sh` stages only `ecms-pro-*`, `SHA256SUMS` and `manifest.json`.
    - `DESKTOP_DOWNLOADS_ENABLED = false` (`apps/web/src/app/core/layout/menu.ts:10`).
    - The v0.1.0 installers in `/mnt/D/tadrebliveECMS-Pro/dist-desktop/` must **not** be published.
    - The release workflow builds Windows and macOS only, unsigned, with no updater (`.github/workflows/desktop.yml`).

**Tooling and the mobile stack**

17. **The current versions on npm (2026-10-20):**
    - `@ionic/angular` 9.0.8 (9.0.0 shipped 2026-08-19) and 8.8.19. Both list `zone.js >=0.13` as a peer. *(Step 0 pins
      9.0.7: 9.0.8 of 2026-10-14 was under two weeks old.)*
    - `@capacitor/*` 8.5.3, whose CLI wants Node ≥ 22.
    - `@capacitor-mlkit/barcode-scanning` 8.2.1 ships **only a podspec** on iOS, with no `Package.swift`, while
      Capacitor 8 defaults to SPM.
    - `@aparajita/capacitor-secure-storage` 8.0.1 stores with AndroidKeyStore AES-GCM and the Keychain (with
      `accessibleAfterFirstUnlockThisDeviceOnly`).
    - `@capacitor/privacy-screen` 2.0.1 offers Android `FLAG_SECURE` and the iOS app-switcher cover, but no capture
      events. *(S0: on Android it ALWAYS sets `FLAG_SECURE` — `preventScreenshots` is ignored — so Phase 8 uses it on iOS
      only; Android's app-switcher cover is capture-guard's `setRecentsHidden`.)*
    - The `tauri-plugin-updater` crate is 2.14.0.
18. **The monorepo fits.** The root workspaces are `packages/*` and `apps/*` minus `apps/desktop`, so `apps/mobile`
    joins automatically. The web is Angular 22.2.1 and zoneless. Its i18n is Transloco scopes:
    `apps/web/public/i18n/<scope>/<lang>.json`.
19. **This machine:**
    - the Android SDK is in `~/Android/Sdk` (`ANDROID_SDK_ROOT` is set, `ANDROID_HOME` is not);
    - JDK 17 is on the PATH and `JAVA_HOME` points at 11, but Capacitor 8 needs **JDK 21** *(S0: JDK 21 is installed at
      `/usr/lib/jvm/java-21-openjdk-amd64`; KVM works and two API 37 emulators exist)*;
    - there is no Xcode, so iOS builds run only on GitHub macOS runners.
20. **The store rules forbid paying for the center's ECMS subscription inside the app.** The cart's 3DS redirect does
    `location.assign` to the `FAWRY_REDIRECT_HOSTS` (CART §C), which affects the desktop navigation guard.

## 1. Context and decisions

The web app keeps serving every browser. The app adds a native client for the same API:

```
[ECMS Pro app]  bundled Angular 22 + Ionic UI ── https (CORS, Bearer, body refresh) ──►  https://<slug>.ecms.tadreb.live/api/*
  center slots (tenantId × staff|portal)        ── https ──►  https://ecms.tadreb.live/api/public/app/*  (find-center, version)
  Keychain / Keystore: refresh tokens            ◄── FCM (Android + APNs via Firebase) ── API push worker (FCM HTTP v1)
[ECMS Pro desktop]  Tauri shell ──► https://<host>/admin (the web app, cookies)  + updater ──► /downloads/latest.json
```

| # | Decision | Why |
|---|---|---|
| D1 | **One app, slots per (center, kind).** `kind` is `staff` (kiosk is a staff mode) or `portal` (guardian or student: one phone identity) | A teacher who is also a parent, or a staff member of two centers, switches slots without signing out |
| D2 | **Angular 22.2.1** (the web's exact version, one lockfile), **Ionic 9.0.x**, falling back to **8.8.x**, and **Capacitor 8.5.x**. Zoneless or zone.js is decided by spike S0 (§4.1) | Shared services, one Angular upgrade path |
| D3 | **A bundled UI only.** No remote URL is ever loaded in the WebView; external links open in the system browser | Apple 4.2 / 2.5.2, the owner's rule, and a hard CSP |
| D4 | **Separate body-token endpoints** under `…/mobile/*`. The cookie endpoints and their CSRF guard stay untouched | Nothing on the web changes |
| D5 | **Audiences `m:t:<id>` and `m:p:<id>`** with claims `{sub, ver, fam, dev}`. Both guards check the family **and** the device live | A lost phone is cut off at once, not after 15 minutes |
| D6 | **CORS for exactly `capacitor://localhost` and `https://localhost`**, with no credentials and listed headers. No security decision depends on Origin (no cookie ever rides along) | Every Capacitor app shares those origins, so Origin proves nothing; the bearer tokens do |
| D7 | **The app talks only to `*.ecms.tadreb.live`** (the primary subdomain; CSP `connect-src`). Custom domains resolve to `primaryHost` through boot | One TLS and App-Links story; no pinning needed |
| D8 | **FCM HTTP v1 for both platforms** (`@capacitor-firebase/messaging`). Payloads carry **loc-keys and ids only** | One sender, and no personal data in the push path |
| D9 | **Online-first with an encrypted read cache. No offline writes in v1.** Payments keep their Idempotency-Key retries | No conflicting attendance or money writes |
| D10 | **A new `packages/client`**: Angular, Taiga-free services and state moved out of the web, with no behaviour change on the web | Do not fork POS, attendance or portal logic |
| D11 | **Kiosk = a paired kiosk-only account** through a one-time QR from the web | No password typed on a door tablet |
| D12 | **Everything ships OFF.** The new platform setting `apps` holds the pilot list and the push and directory switches, as `portal` and `whatsapp` do | API first, inert |
| D13 | **No payments in the app.** It never shows the center subscription's checkout or a link to it | App Store 3.1.1 / Play payments policy |
| D14 | **The desktop stays a thin shell.** The updater runs in Rust; remote pages keep **no IPC**; capture protection is decided by the shell per window | Same security model as v0.1 |
| D15 | **Phase 9 seams:** lazy `learn/**` routes and tab predicates, the local Capacitor plugin `capture-guard`, desktop protected windows (§4.18, §5.6) | The LMS plugs in without touching shells |

## 2. API changes

### 2.1 The mobile session model

| | Web staff (today) | App staff | App kiosk | Web portal (today) | App portal |
|---|---|---|---|---|---|
| Access audience | `t:<id>` | `m:t:<id>` | `m:t:<id>` | `p:<id>` | `m:p:<id>` |
| Access TTL | 15 min | 15 min | 15 min | 15 min | 15 min |
| Refresh carrier | cookie | **body**, Keychain / Keystore | body | cookie | body |
| Refresh store | `user_sessions` | `user_sessions` (`client='app'`) | same | `portal_sessions` | `portal_sessions` |
| Sliding TTL | 30 d | 30 d | 30 d | 60 d | 60 d |
| Absolute cap (`*_devices.hard_expires_at`) | none | **180 d** | **365 d** | none | **180 d** |
| Reuse grace | 10 s | **120 s, single live row** | 120 s | 10 s | 120 s |
| Revocation takes effect | ≤ 15 min | **at once** (guard check) | at once | at once | at once |
| Device cap | none | **5 live app devices** per user (LRU revoked) | 20 per kiosk user | 5 families (web + app together) | same 5 |

- **`RefreshTokens` gains options `{ reuseGraceMs, singleLive }`.** With `singleLive`, a benign-race reissue revokes
  the family's other live rows. A phone has one client per family, so a lost response followed by a retry never ends
  the session.
- **Device binding.**
  - Each slot generates its own random UUID v4, the `deviceId`. It is per center and kind, so there is no cross-center
    identifier.
  - The app sends it in `X-ECMS-Device` and in every refresh or logout body. The server stores `sha256(deviceId)`.
  - A refresh whose deviceId differs from the family's device revokes the family and answers **401
    `device_mismatch`** (a theft signal).
- **`X-ECMS-Client` is required on every mobile endpoint:** `ECMS-App/<semver> (<ios|android> <os>; <build>)`.
  `MOBILE_CLIENT_RE` parses it.
- **Later hardening, not Phase 8:** a device key pair in the Secure Enclave / StrongBox with signed refreshes
  (DPoP-like), and App Attest / Play Integrity for the kiosk and the Phase 9 player.

### 2.2 Staff mobile endpoints (`apps/api/src/auth/mobile/**`, new)

Every route is `@Public() @MobileApi()`, center hosts only (a platform host answers 404).

| Route | Body → answer | Notes |
|---|---|---|
| `POST /api/auth/mobile/login` | `MobileLoginRequest {login, password, device: DeviceInfo}` → `MobileAuthResponse` | `AuthService.login` logic (lockout, dummy hash); creates the `staff_devices` row and the family, enforces the 5-device cap. A kiosk-only account is **refused** here (409 `pairing_required`): kiosks pair |
| `POST /api/auth/mobile/refresh` | `{refreshToken, deviceId}` → `MobileAuthResponse` | Device binding, `hard_expires_at`, stale family, the center still listed in `apps.mobile`; updates `last_seen_at`, `app_version` |
| `POST /api/auth/mobile/logout` | `{refreshToken, deviceId}` → 204 | Revokes the family and the device; clears the push token |
| `POST /api/auth/mobile/pair` | `KioskPairRequest {code, device}` → `MobileAuthResponse` (`device.mode='kiosk'`) | §2.5 |

- **Shapes.** `MobileAuthResponse = AuthResponse & { refreshToken, refreshExpiresAt, device: { id: <public uuid>, mode } }`.
  `DeviceInfo = { id, platform: 'ios'|'android', appVersion, build, osVersion, label? }`, where `label` is the
  manufacturer and model, ≤ 60 characters.
- **`auth/token.service.ts`:**
  - `signMobileAccess(user, ver, tenantId, fam, devPublicId)`;
  - `verifyAccess(token, audiences: string[])`, which returns `aud`, `fam` and `dev`.
- **`JwtAuthGuard`** accepts `[t:<id>, m:t:<id>]` on center hosts. For `m:t:`, one indexed query checks:
  - that `staff_devices` has `family_id = fam`, `user_id = sub`, `revoked_at is null` and `hard_expires_at > now()`;
  - that a live `user_sessions` row of that family exists;
  - that the center is still in `apps.mobile` (setting cached 60 s).

  Any miss is **401 `token_revoked`**. `t:` tokens behave exactly as today. `ctx().device = { id, mode }` is set.
- **SSE.** `hub.ts`'s `HubStream` gains `familyId`. `recheckStreams` judges an app stream by its own family and device,
  not by "any session".

### 2.3 Portal mobile endpoints (`apps/api/src/portal/auth/mobile/**`, new)

Every route is `@PortalPublic() @MobileApi()`: 404 `portal_disabled` while the portal is closed, and 404
`mobile_disabled` while the center is not listed.

| Route | Body → answer | Notes |
|---|---|---|
| `POST /api/portal/auth/mobile/request` | `{phone, lang, resendOf?}` (device from the header) → `PortalOtpRequestResponse` | Same answer and timing floor as the web; the limits are counted per device (§2.11) |
| `POST /api/portal/auth/mobile/verify` | `{challengeId, phone, code, device}` → `MobilePortalAuthResponse` | Same checks as `verifyCode`; creates `portal_devices` and a `portal_sessions` family; the 5-family cap is shared with the web |
| `POST /api/portal/auth/mobile/link` | `{token, device}` → `MobilePortalAuthResponse` | Redeems a staff login link opened as an App Link |
| `POST /api/portal/auth/mobile/refresh` | `{refreshToken, deviceId}` | `PortalSessionStore` with the identity lock, plus device binding |
| `POST /api/portal/auth/mobile/logout` | `{refreshToken, deviceId}` → 204 | |
| `POST /api/portal/auth/mobile/code` | `MobilePortalCodeRequest {code, pin, lang?, device}` → `MobilePortalAuthResponse` | Phase 9 D24 (`LEARN_SIGN_IN_PATHS.mobileCode`): a student's center-issued code + PIN, the checks, locks and timing floor of `/api/portal/auth/code` (L-A2's `code-sign-in.ts`) + the device; added at step 0 |

- **The guard.** `PortalAuthGuard` accepts `m:p:<id>` too and adds the `portal_devices` live check to its existing
  query (one round trip).
- **«الأجهزة».** `GET /api/portal/sessions` lists app devices with their label, «تطبيق ECMS Pro على Android».
- **Self-service erase «حذف حسابي في البوابة»:** `POST /api/portal/me/erase {confirm: true}` → 204, with
  `@PortalApi({notice:false})`.
  - It reuses `portal/data/portal-erase.ts` for the caller's own phone: the identity, sessions, devices, notifications
    and attempts.
  - The center's student records are not touched.
  - Apple 5.1.1(v) needs it, because a portal identity is created at the first sign-in.

### 2.4 Devices: tables, management, revocation

**Staff device routes** (`auth/devices.controller.ts`, staff token web or app, `@AllowReadOnly`):

| Route | Answer |
|---|---|
| `GET /api/auth/devices` | `StaffDeviceDto[]`: the web sessions (one row per live family: «متصفح», created, last used) and the app devices (`label`, `platform`, `appVersion`, `mode`, `push`, `current`) |
| `DELETE /api/auth/devices/:id` | 204. `:id` is a device public id or `web:<sessionId>` |
| `DELETE /api/auth/devices?others=1` | 204: every family except the caller's |
| `PUT /api/auth/devices/current/push` | `PushRegisterRequest {token \| null, enabled, lang}` → 204 (app token only; §2.9) |

**Admin routes** (`modules/users/user-devices.controller.ts`, `@Can('users:manage')`, never on the owner unless the
caller is the owner):

| Route | Answer |
|---|---|
| `GET /api/users/:id/devices` | `StaffDeviceDto[]` |
| `DELETE /api/users/:id/devices/:deviceId` | 204 |
| `DELETE /api/users/:id/devices` | 204: every app device and every session of that user |
| `POST /api/users/:id/kiosk-pairing` | `KioskPairingCreateResponse` (§2.5) |
| `DELETE /api/users/:id/kiosk-pairing` | 204 |

**Revocation matrix.** Every path below ends the app device's access at once (the guard's live check):

- logout;
- «تسجيل الخروج من الأجهزة الأخرى»;
- an admin revoke;
- a password change or reset (`revokeAll` plus `staff_devices.revoked_at`);
- a deactivation;
- a `token_version` bump;
- the cap's LRU;
- refresh reuse or a device mismatch;
- the portal switched off, an identity revoked or erased;
- the center removed from `apps.mobile`.

Each revocation also clears `push_token` and calls `invalidateUserCache`, so the streams re-check.

### 2.5 Kiosk pairing

1. **The admin starts it.** On a kiosk-only user's form, «ربط جهاز حضور ذاتي» calls
   `POST /api/users/:id/kiosk-pairing`.
   - The API inserts `device_pairings {code_hash, user_id, created_by, expires_at = now()+10 min}`.
   - It answers `{code, url: https://<primaryHost>/app/pair#c=<code>, expiresAt}`. The code is 16 Crockford base32
     characters (80 bits) and is shown once.
   - The web renders the QR (lean-qr) and the code as text.
   - A user who is not kiosk-only gets **409 `pairing_not_kiosk`**.
2. **The tablet pairs.** In the app's picker, «ربط جهاز حضور ذاتي» scans the QR. The app parses it strictly (§4.10),
   checks the host through boot, shows the center's name for confirmation, then calls
   `POST /api/auth/mobile/pair {code, device}`.
3. **The server checks the code.** It must be unused and unexpired, and the user active and still kiosk-only. The
   server creates the device (`mode='kiosk'`, 365 d absolute) and the family, and marks the pairing used. Limits:
   10/min per host and IP; a wrong code counts as a failure.
4. **The web refreshes the list** and shows «تم ربط الجهاز». The kiosk device appears in the user's devices, where it
   can be revoked.

### 2.6 The mobile gate, CORS, CORP and Caddy

- **`@MobileApi()`** (`auth/decorators.ts`, metadata `ecms:mobile`) is read by the global `MobileGateGuard`, which
  runs after `RouteKindGuard` and before `JwtAuthGuard`:
  1. the center is listed in `apps.mobile`, else 404 `mobile_disabled`; on the marketing host, the `/api/public/app/*`
     @MobileApi routes answer only while `apps.mobile` lists ANY center (step 0 ships this step; find-center sends codes,
     so it stays closed while the app is off);
  2. `X-ECMS-Client` parses, else 400 `mobile_client_required`;
  3. Origin is absent or in `MOBILE_APP_ORIGINS`, else 403 `bad_origin`;
  4. on login, verify, link and pair: the version is not below `app_release.<platform>.min`, else **426
     `app_update_required`**.
- **CORS** (`core/http/cors.ts`, new, registered first in `app-setup.ts`). It applies to `/api/*` only:
  - The allowed origins are `MOBILE_APP_ORIGINS`, plus `MOBILE_DEV_ORIGINS` (env, comma-separated, **refused at
    startup when `NODE_ENV=production`**) for the browser e2e and the showcase.
  - Every matching response gets `Access-Control-Allow-Origin: <origin>` and `Vary: Origin`.
  - There is never an `Allow-Credentials` header.
  - A preflight `OPTIONS` gets **204** with:
    - `Allow-Methods: GET, POST, PUT, PATCH, DELETE`;
    - `Allow-Headers: Authorization, Content-Type, Accept-Language, X-ECMS-Client, X-ECMS-Device, Idempotency-Key, If-Match, Last-Event-ID`;
    - `Max-Age: 600`.
  - `Expose-Headers` lists `ETag, Retry-After, Content-Disposition, X-Request-Id`.
  - Errors carry the headers too: tenant 404/423, guards 401/402/403, 429.
- **The cookie endpoints are untouched.** A Capacitor origin still gets 403 on `/api/auth/refresh` and
  `/api/portal/auth/*` (a spec asserts it).
- **CORP.** `GET /api/public/center-logo` sets `Cross-Origin-Resource-Policy: cross-origin` (a public image). Nothing
  else changes.
- **Caddy** (`deploy/caddy/common.caddy`, imported by every host):
  - `handle /.well-known/apple-app-site-association` and `/.well-known/assetlinks.json`: files from
    `deploy/caddy/static/well-known/`, `Content-Type: application/json`, `Cache-Control: public, max-age=3600`, no
    redirect;
  - they come before ecms-site;
  - `PLATFORM_SITE_PATHS` and `CENTER_NEVER_SITE_PATHS` add `APP_LINK_PATHS`, which the disjointness spec covers;
  - `scripts/test/caddy*.spec.ts` cover them.
- **Logging.** `request-log.ts` logs only paths; keep it so, so tokens and the `X-ECMS-Device` value never reach a log.

### 2.7 Boot and portal links

**`BootResponse` (center hosts)** gains two fields:

- `primaryHost: string`: `slugHost(tenant)`, sent **only together with `app`** (step 0: an unlisted center's boot stays
  byte for byte the one before Phase 8).
- `app?: { mobile: boolean; push: boolean }`: present only while the center is listed in `apps.mobile`. The answer is
  otherwise byte-identical to today's. The desktop's serde ignores unknown fields; `live_boot.rs` checks it.

**Portal login links** move to `https://<primaryHost>/portal/login#t=…` (`portal-staff.service.ts`) **while the center is
listed in `apps.mobile`** (step 0: an unlisted custom-domain center keeps today's links). The receipts already do this.
A custom-domain link still works in a browser; only the subdomain opens the app.

**New SPA routes on center hosts** (`apps/web`, `features/app-landing/**`):

- `/app` and `/app/*`: «تطبيق ECMS Pro للمحمول», with the store badges once published (else «قريبًا») and a link to
  `/admin` or `/portal`.
- `/app/pair`: «افتح هذا الرمز من تطبيق ECMS Pro على الجهاز اللوحي».

### 2.8 Discovery

**The picker** (§4.7) adds a center in any of these ways:

- typing its address (slug or domain, the desktop's normalizer rules);
- scanning any QR whose host is `<slug>.ecms.tadreb.live` (a receipt `/r/…`, the new center poster `/app`, the kiosk
  pairing QR);
- opening an App Link;
- «نسيت عنوان المركز؟».

**Find-center for the app** (`commerce/signup/app-find-center.ts`, `@SiteApi() @Public() @MobileApi()`, marketing
host):

| Route | Answer |
|---|---|
| `POST /api/public/app/find-center/start {phone, lang}` | `{challengeId, otp}`. New OTP purpose `app_find_center` (its own OTP_LIMITS row, counted per device + IP; same answer and timing for every phone; delivered only when the phone matches something) |
| `POST /api/public/app/find-center/verify {challengeId, code}` | `{ centers: AppFoundCenter[] }` = `{slug, primaryHost, nameAr, nameEn, roles: ('owner'\|'staff'\|'guardian'\|'student')[]}` |

- **Without the directory**, the answer lists only the owner's centers (today's rule).
- **With `apps.directory = true`** (optional WP P8-A5), it also lists the centers where the phone is:
  - an active staff user;
  - a guardian or second guardian (`students.guardian_phone`, `portal_contacts`) at a center whose portal is open;
  - a student (`students.phone`) at a center that allows students' own numbers.
- **The directory table.** Platform table `app_directory (phone_hash, tenant_id, kind, refreshed_at, PK (phone_hash,
  tenant_id, kind))`.
  - The keyed `phoneHash()` HMAC is used, never a raw phone.
  - `REVOKE ALL FROM ecms_site_ro`.
  - A nightly diff job `platform/app-directory/app-directory.job.ts` iterates the centers with leased pools.
  - The directory **only suggests**: the center's own sign-in still decides.
  - It is a new cross-center index, so it ships OFF and is turned on only after the DPIA update and the owner and
    lawyer's yes.

**Universal Links and App Links (on `*.ecms.tadreb.live`).** For a wildcard domain, both OSes fetch the file from the
base domain `ecms.tadreb.live`; Caddy also serves it on every host.

- **The AASA file:**

  ```json
  {"applinks":{"details":[{"appIDs":["<TEAMID>.live.tadreb.ecms.app"],
    "components":[{"/":"/portal/login","#":"t=*"},{"/":"/app"},{"/":"/app/*"}]}]}}
  ```

- **`assetlinks.json`:** `delegate_permission/common.handle_all_urls` for package `live.tadreb.ecms.app`, with the SHA-256
  of the **Play App Signing** certificate and of the **upload** certificate (internal builds).
- **The Android intent filter:** `autoVerify="true"`, scheme `https`, host `*.ecms.tadreb.live`, paths `/portal/login`
  and `/app`. Without verification, Android 12+ opens the browser, so no other app can hijack the link.
- **The iOS entitlement:** `com.apple.developer.associated-domains = applinks:*.ecms.tadreb.live`.
- **The custom scheme `ecmspro://center?h=<host>`** exists only for the web's «افتح في التطبيق» button. It **never**
  carries a token.

### 2.9 Push

**Credentials and switches**

- **`platform_secrets` key `fcm.service_account`** holds the service-account JSON. It is written by
  `cli/push-credentials.ts set` over stdin (the `odoo-credentials` pattern) and opened in memory only.
  `PLATFORM_SECRET_KEYS` adds it; it is **not** admin-settable from the UI.
- **The project id** comes from that JSON.
- **The switch:** platform setting `apps.push` (default false), and a center must also be listed in `apps.mobile`.

**The sender** (`modules/push/fcm-client.ts`) uses `node:crypto` only, no firebase-admin (the 1 GB VPS):

- The OAuth token: an RS256 JWT `{iss: client_email, scope: …/auth/firebase.messaging, aud: token_uri}` posted to
  `token_uri`, cached until 5 minutes before expiry.
- The send: `POST https://fcm.googleapis.com/v1/projects/<id>/messages:send`, 10 s timeout, 4 in flight per process.
- Errors:

  | Answer | Action |
  |---|---|
  | `UNREGISTERED`, `INVALID_ARGUMENT` (token), `SENDER_ID_MISMATCH` | Clear the device's token; the row ends `dropped` |
  | `UNAVAILABLE`, `INTERNAL`, `QUOTA_EXCEEDED` | Exponential backoff that honours `Retry-After`, up to 5 attempts |
  | 401 | Refresh the OAuth token once |

- `FCM_API_BASE` and `GOOGLE_TOKEN_URL` env (development and tests only) point at `test/fakes/fake-fcm.ts`.

**The outbox and worker** (`modules/push/{push-outbox,push-drain,push-wake,push-sweep.job}.ts`, the `wa-*` pattern):

- Producers insert `push_outbox` rows **in their transaction**. `pushWake(tenant)` runs after the commit, debounced
  500 ms.
- A 60 s sweep visits the centers in `apps.mobile` that have due rows.
- Rows are claimed with `SKIP LOCKED`, a lease and a token. Before sending, the drain **re-checks**:
  - the device is live and its token set;
  - the category is not muted;
  - for a staff row, the user is active;
  - for a portal row, the identity is active, its notice accepted, the portal open, and the student still among
    `PortalAccessResolver.studentIdsFor(phone)`.

  A failed check drops the row.
- Each kind has a TTL (chat 1 h, attendance 6 h, others 24 h). An older row expires. The same TTL goes into
  `android.ttl` and `apns-expiration`.
- **Portal quiet hours:** a portal row due between 22:00 and 07:00 Cairo moves to 07:00.
- Retention: terminal rows 7 days.

**Staff producers**

- `bus.ts notify()` calls a registered hook, `pushHooks.staffDelivered(conn, deliveries)`. It is registered by the
  push module, so there is no import cycle.
- The hook enqueues one row per (receipt × the user's live, push-enabled app device) for the kinds in
  **`STAFF_PUSH_KINDS`** (step 0):
  - `attendance.not_taken`, `attendance.absences`;
  - `session.cancelled`, `session.moved`, `session.substitute`;
  - `group.full`;
  - `payment.voided`, `payment.refunded`;
  - `dues.overdue_digest`;
  - the site inquiry kind, the WhatsApp `paused` / `template_rejected` kinds, `import.failed`, and announcements.
- High-volume kinds stay in-app only: `payment.collected`, `billing.monthly_ran`, `import.done`, …
- The user's existing `notificationPrefs.muted` applies.
- **Chat inbound** (`whatsapp/chat/chat-live.ts`, its `onWaCoreEvent` inbound branch, a one-line hook): the assigned
  agent, else every user for whom `canReadChat(user)` holds (never a teacher-limited user, as for the stream).
  `collapse_key = chat:<conversationId>`.

**Portal producers** (`modules/push/portal-events.ts`, new). Each event writes a `portal_notifications` row per
identity and push rows per device. It is a no-op unless `apps.push`, the center is listed, and the portal is open.

| Kind (`PORTAL_PUSH_KINDS`) | Source (small hunk owned by P8-A3) | When |
|---|---|---|
| `attendance.absent` | `modules/notifications/attendance-sweep.job.ts` | Session end + 15 min, still absent (re-checked at send) |
| `attendance.late` | `modules/attendance/attendance.service.ts` (save, check-in) | Mark + 5 min, re-checked |
| `attendance.arrived` (pref default **off**) | `modules/pos/kiosk.ts`, check-in | At once |
| `exam.results_published` | marks: the exam `publish` | At once, per student with a mark |
| `session.cancelled`, `session.moved` | `modules/groups/sessions.ts` | At once, to enrolled students |
| `payment.recorded` | `modules/billing/payments.ts`, collect | At once (no amount in the payload) |

**Preferences**

- **Staff:** the in-app `muted` categories, plus a per-device switch (`staff_devices.push_enabled`, from
  `PUT …/devices/current/push`).
- **Portal:** `portal_identities.push_prefs` jsonb `{attendance, exams, schedule, money, arrived}` through
  `GET|PUT /api/portal/push/prefs`, plus a per-device switch through `PUT /api/portal/devices/current/push`.

**Portal notifications list** (`portal/data/portal-notifications.controller.ts`, `@PortalApi`):

- `GET /api/portal/notifications?before=&limit=` returns only the rows of students the identity sees **now**.
- `POST /api/portal/notifications/:id/read` and `POST /api/portal/notifications/read-all`.
- Retention 90 days; the erase deletes them.

**The payload contract (`PushData`, step 0)**

```
message: { token,
  data: { v:"1", s:"<device public id>", k:"<kind>", r:"<route key>", id?:"<notification id>", sid?:"<student id>" },
  android: { priority, ttl, collapse_key?, notification: { title_loc_key:"push_<s|p>_<kind>_t", body_loc_key:"push_<s|p>_<kind>_b",
             channel_id:"ecms_<category>", visibility:"PRIVATE", tag? } },
  apns: { headers: { "apns-priority", "apns-expiration", "apns-collapse-id"? },
          payload: { aps: { alert: { "title-loc-key", "loc-key" }, sound:"default", "thread-id":"<s>" } } } }
```

- **No text, no names, no amounts, no phones, no codes, no URLs.** The OS renders the text from strings bundled in the
  app (§6.5).
- `s` routes the tap to the right slot.
- `sid` and `id` are internal integers, meaningful only with a valid session of that center.

### 2.10 App version (the update gate)

- **`GET /api/public/app/version?platform=ios|android&version=1.2.3&build=123`** is `@Public @AnyHost @SiteSafe
  @SkipThrottle`, cached 5 minutes. It answers `AppVersionDto {status: 'ok'|'soft'|'force', latest, min, storeUrl,
  notes?: L}`.
- **The data:** platform setting `app_release` = `{ android: {latest, min, soft, storeUrl}, ios: {…}, notes: L }`,
  edited in the console's platform settings, in a new «التطبيقات» section (`features/admin/settings/apps.section.ts`).
- **The status:**
  - `force` when the version is below `min`;
  - `soft` when it is below `soft` (or `latest`, when `soft` is null);
  - otherwise `ok`.
- Any failure answers `ok` (silent). The moodleapp lesson: an outage must never lock users out.

### 2.11 Rate limits for app clients

The device id is chosen by the client, so **every per-device counter is paired with a higher per-IP ceiling**.
Rotating ids from one network buys at most the IP ceiling. The per-phone limits and the center's daily cap stay
unchanged; they are the real cost guards.

| Limit | Web (today) | App (`X-ECMS-Device` present) |
|---|---|---|
| Global throttler | 300/min per host + IP | 300/min per host + IP + device **and** 1,200/min per host + IP (named throttler `ip`) |
| Staff login | 10/min per host + IP | 10/min per device, 40/min per IP |
| Refresh (staff, portal) | 120/min per host + IP | 30/min per device, 600/min per IP |
| Portal codes per phone + network | 3 / 15 min, 6 / day per phone + IP | the same per phone + **device** |
| Codes per phone | 12 / day | unchanged |
| Codes per network | 60 / h per IP | 120 / h per IP |
| IP share of the center budget | 10 / day | 5 / day per device **and** 30 / day per IP |
| Lock after failures | phone + IP 10/h → 60 min; IP 60/h | phone + device 10/h; device 30/h; IP 120/h |
| Pairing | — | 10/min per IP; 5 failures per code end it |

Implementation:

- `EcmsThrottlerGuard.getTracker` appends the device hash when the request carries a valid mobile client header.
- `portal/auth/limits.ts` and `commerce/otp/otp-policy.ts` take `{ip, deviceHash | null}`.
- New columns: `portal_auth_attempts.device_hash` (tenant) and `otp_challenges.device_hash` (platform), each with an
  index.

### 2.12 Migrations (expand-only, NOWAIT preamble, idempotent; numbers fixed at step 0)

The provisional numbers were tenant 0017 and platform 0013. **They are taken** (2026-10-21): platform 0013 / 0014 by
invoice_close_missing / owner_password_reset, tenant 0017 / platform 0015 by Phase 9 «التعلّم» (built first,
docs/CONTRACTS.md «Phase 9 — step 0»). Phase 8 takes the next free numbers at its step 0 (today: **tenant
`0018_mobile_apps.sql`** and **platform `0016_mobile_apps.sql`**); the lead assigns them.

**Tenant**

- **`staff_devices`:**
  - `id`, `public_id uuid unique default gen_random_uuid()`;
  - `user_id → users ON DELETE CASCADE`, `family_id text unique`, `device_hash text`;
  - `mode text check (staff|kiosk)`, `platform text check (ios|android)`, `app_version`, `os_version`, `label`;
  - `push_token`, `push_enabled bool default true`, `push_lang check (ar|en)`, `push_token_at`;
  - `hard_expires_at`, `created_at`, `last_seen_at`, `revoked_at`, `revoke_reason`;
  - indexes: `(user_id) where revoked_at is null`; **unique** `(push_token) where push_token is not null and
    revoked_at is null`. A token re-registered on a new row is first cleared from the older rows.
- **`portal_devices`:** the same columns, with `identity_id → portal_identities ON DELETE CASCADE` and no `mode`.
- **`device_pairings`:** `id`, `user_id → users CASCADE`, `code_hash unique`, `created_by → users SET NULL`,
  `expires_at`, `used_at`, `device_id → staff_devices SET NULL`, `created_at`.
- **`push_outbox`:**
  - `id bigint identity`, `target check (staff|portal)`, `device_id int`, `kind`, `data jsonb`, `collapse_key`,
    `dedupe_key unique`, `ttl_sec`;
  - `due_at`, `status check (queued|sending|sent|failed|dropped|expired)`, `attempts`, `lease_until`, `lock_token`,
    `last_error`, `created_at`, `updated_at`, `sent_at`;
  - a partial due index and a terminal index.
- **`portal_notifications`:** `id`, `identity_id → portal_identities CASCADE`, `student_id → students CASCADE`, `kind`,
  `params jsonb` (ids and dates only), `created_at`, `read_at`; index `(identity_id, id desc)`.
- **`ALTER`s:**
  - `user_sessions ADD client text not null default 'web' check (web|app)`;
  - `portal_identities ADD push_prefs jsonb not null default '{}'`;
  - `portal_auth_attempts ADD device_hash text`, plus its index.

**Platform**

- `otp_challenges ADD device_hash text`, plus its index.
- `app_directory` (§2.8): created now, filled only when switched on.
- `REVOKE` both from `ecms_site_ro`.

**Retention** (in the existing jobs):

| Data | Kept |
|---|---|
| Revoked devices | 30 days |
| Terminal outbox rows | 7 days |
| Portal notifications | 90 days |
| Used or expired pairings | 7 days |

### 2.13 Route inventory (new or changed)

The inventory spec (`test/auth/route-inventory.spec.ts` + `.snap.txt`) gains the `ecms:mobile` key and lists each of
these routes.

| Method and path | Host | Gate | Auth | WP |
|---|---|---|---|---|
| `POST /api/auth/mobile/{login,refresh,logout,pair}` | center | `@Public @MobileApi` | body | A1 |
| `GET /api/auth/devices`, `DELETE /api/auth/devices[/:id]` | center | `@AllowReadOnly` | staff (t: or m:t:) | A1 |
| `PUT /api/auth/devices/current/push` | center | `@AllowReadOnly` | m:t: only | A3 |
| `GET /api/users/:id/devices`, `DELETE /api/users/:id/devices[/:deviceId]` | center | `@Can('users:manage')` | staff | A1 |
| `POST\|DELETE /api/users/:id/kiosk-pairing` | center | `@Can('users:manage')` | staff | A1 |
| `POST /api/portal/auth/mobile/{request,verify,link,code,refresh,logout}` | center | `@PortalPublic @MobileApi` (verify, link, code: `versionGate`) | body | A2 |
| `POST /api/portal/me/erase` | center | `@PortalApi({notice:false})` | p: or m:p: | A2 |
| `PUT /api/portal/devices/current/push`, `GET\|PUT /api/portal/push/prefs` | center | `@PortalApi` | m:p: (prefs: either) | A3 |
| `GET /api/portal/notifications`, `POST …/:id/read`, `POST …/read-all` | center | `@PortalApi` | p: or m:p: | A3 |
| `POST /api/public/app/find-center/{start,verify}` | marketing | `@SiteApi @Public @MobileApi` | — | A4 |
| `GET /api/public/app/version` | any | `@Public @AnyHost @SiteSafe` | — | A4 |
| `GET /api/boot` (adds `primaryHost`, `app`) | any | unchanged | — | A4 |
| `GET /api/public/center-logo` (adds CORP) | center | unchanged | — | A4 |
| `GET /.well-known/{apple-app-site-association,assetlinks.json}` | all (Caddy) | static | — | A4 |
| `OPTIONS /api/*` from the app origins | all | CORS middleware | — | A1 |

### 2.14 Docs and the DPIA

- **Reverse the «Native apps» non-goal** in `docs/SAAS-PLAN.md:563` and `docs/SAAS-DESIGN.md:1818`. Point both to this
  file.
- **`docs/PORTAL.md`:**
  - §2 inventory: app devices (label, platform, versions, device hash), push tokens, portal notifications, push
    preferences.
  - §6: the mobile sessions, device binding, absolute caps, and the self-service erase.
  - §7 risks:
    - a lost phone with a long session (controls: the device list, immediate revocation, the optional biometric lock);
    - the lock-screen preview (controls: loc-key payloads with no data, `visibility: PRIVATE`);
    - the directory, if turned on.
  - §8 transfers: **Google (FCM) and Apple (APNs) as sub-processors.** They receive the device token, the kind and
    internal ids; never a name, a phone or an amount.
  - §9 retention, §10 erase (devices and notifications), §11: a new processor notice version **only if** the lawyer
    asks (bumping `PORTAL_PRIVACY_NOTICE.version` makes every guardian accept again).
- **`docs/PRIVACY.md`:** rows for app devices, push, the store analytics we do **not** use, and the directory.
- **`docs/OPS.md`:**
  - `cli push-credentials`, the `apps` and `app_release` settings, and the well-known files;
  - the mobile release runbook, and the desktop release, signing and updater-key custody.
- **New `docs/MOBILE.md`:** the app's architecture, local builds, CI, the store checklists and the device QA matrix.
- **`apps/desktop/README.md`:** the updater, signing, the protected-window seam, and the known limits (no web
  notifications in WKWebView; a printing dialog every time).

## 3. Shared code: `packages/client` (`@ecms/client`)

**What it is.** A source package of Angular 22 code with no Taiga and no Ionic. Its dependencies are `@ecms/shared`,
`@angular/core`, `@angular/common/http`, `@angular/cdk/bidi`, `@jsverse/transloco` and `rxjs`.

- `package.json` declares `"exports": { "./*": "./src/*.ts" }` and `"sideEffects": false`.
- Both apps map `@ecms/client/*` through tsconfig `paths` and compile it with their own builder.
- P8-C verifies that the Angular application builder compiles path-mapped sources outside the project root (adding
  them to `tsconfig.app.json` `include`). If it cannot, it builds the package with ng-packagr (partial Ivy) and
  records the choice in CONTRACTS.
- Specs live in `packages/client/src/**/*.spec.ts`, added to the root `vitest.config.ts`.

**What moves (with `git mv`, specs alongside; all are verified free of Taiga imports today):**

| Area | Files (from `apps/web/src/app/…`) |
|---|---|
| scan / POS | `features/pos/{scan-router,beep,wake-lock,kiosk.state,pos-api,pos.state}.ts`, `features/payments/{collect-submission,fifo,payment-mismatch}.ts` |
| attendance | `features/attendance/{attendance-api,attendance-sheet.state,session-phase}.ts` |
| portal | `features/portal/{portal-api,portal-errors,portal-data,portal-config,portal-link}.ts`, `ui/portal-format.ts`, `home/portal-home.store.ts` |
| chat | `features/chat/{chat-api,chat.model}.ts` |
| notifications | `core/notifications/{sse,notification-text,nav-badges}.ts` |
| i18n and format | `core/i18n/{i18n.service,ltr-number,transloco-loader}.ts`, `shared/forms/time12.ts`, `core/api/access-402.ts` |

**The ports** are abstract classes provided by each app, so the moved code never imports a web or app singleton:

- **`StaffSessionPort`** `{ user, accessToken, can(), refreshOnce(), expire() }`. The web provides
  `{provide: StaffSessionPort, useExisting: AuthService}`; the app provides its `StaffSession`.
- **`PortalSessionPort`**, the surface `PortalApi` and `PortalData` use: `token()`, `state`, `epoch`, `end(reason)`.
  The web's cookie `PortalSession` stays in the web and implements it; the app's `MobilePortalSession` implements it
  over the body tokens.
- **`WakeLockPort`:** the web uses the Screen Wake Lock API, the app `@capacitor-community/keep-awake`.
- **`FeedbackPort`** (beep and haptics): the web uses WebAudio, the app WebAudio + `@capacitor/haptics`.

**How the web keeps working.** P8-C is a pure move, landed and deployable before any app WP:

1. The import paths change (a codemod run with `scripts/codemod-client-imports.mjs`, kept). No code changes beyond the
   port injection lines, and no re-export shims.
2. The web's `app.config.ts` provides the two session ports with `useExisting`.
3. The gates:
   - `npm run build:web`, with the main bundle within ±1 KB of before;
   - typecheck;
   - the full vitest with 0 failed;
   - the e2e core suite, `portal-qa`, `pos`, `kiosk`, `chat` and `notifications` unchanged;
   - the Arabic lint.
4. Relative `/api/...` URLs stay in the services. **The app prefixes the slot's origin in an interceptor** (§4.8), so
   no service needs a base URL.

## 4. `apps/mobile` (`@ecms/mobile`)

### 4.1 Spike S0 (first, 1–2 agent-days, throwaway branch `p8-spike`)

**What it builds.** A two-tab app: `ion-tabs`, `ion-router-outlet`, a modal, an alert, a toast, `ion-input` with
signal forms, `ion-infinite-scroll`, `ion-refresher`, a 1,000-row list, and an RTL toggle. It is built twice:

- **Angular 22.2.1 + `@ionic/angular` 9.0.8** with `provideZonelessChangeDetection()` and `zone.js` **not** loaded,
  using standalone `@ionic/angular/standalone` *(S0: 9.0.7; Ionic 9's standalone components import from `@ionic/angular`
  itself — `/standalone` is gone);*
- the same with `zone.js` 0.15.x.

**What it checks:**

- navigation and back animations, overlays and lifecycle hooks (`ionViewWillEnter`) fire with no zone;
- change detection after plugin callbacks: Capacitor listeners run outside Angular, so the zoneless build needs
  signals or `ChangeDetectorRef`;
- iOS and Android safe areas, with Android 15+ edge-to-edge;
- the Android `assembleDebug` locally with JDK 21, and the iOS simulator build on a GitHub macOS runner;
- smoke tests of three plugins:
  - **secure storage**, with `AfterFirstUnlockThisDeviceOnly`;
  - **`@capacitor-mlkit/barcode-scanning`**, checking its CocoaPods requirement against Capacitor 8's SPM default. The
    fallbacks, in order: the iOS project on CocoaPods, then `@capacitor/barcode-scanner` 3.1.3 on iOS;
  - **`@capacitor-firebase/messaging`**, getting a token on both platforms.

**Decision rule:**

- Ionic 9 + zoneless if every check passes.
- Else Ionic 9 + zone.js, **in apps/mobile only**; `packages/client` is signal-based and does not care.
- Else Ionic 8.8.x.

The result goes in CONTRACTS «Phase 8 — S0».

### 4.2 Structure

```
apps/mobile/
  package.json  angular.json  ionic.config.json  capacitor.config.ts  tsconfig{,.app,.spec}.json
  resources/ (icon.png 1024, icon-foreground/background, splash{,-dark}.png)   native-strings/{ar,en}.json
  plugins/capture-guard/  (local Capacitor plugin, §4.18)
  android/  ios/          (generated by `cap add`, committed; secrets never committed)
  src/ index.html (CSP meta)  main.ts  global.scss  theme/{tokens,ionic,rtl}.scss  i18n/app/{ar,en}.json
  src/app/ app.config.ts  app.routes.ts
    core/ slots/  auth/  http/  push/  update/  links/  cache/  platform/  i18n/
    shell/ staff-tabs  portal-tabs  kiosk-shell  slot-switcher.sheet  tab-registry.ts
    features/ picker/ login/ staff/{dashboard,attendance,pos,students,reminders,chat,notifications,more}/
              portal/{children,student/*,notifications,more}/  kiosk/  learn/ (Phase 9: an empty lazy route, flag-gated)
    ui/ (Ionic-based pieces: card, empty-state, problem, money, status-chip, skeletons, offline-banner)
  test/ (vitest specs of pure logic)
```

- **Workspace:** the root scripts add `build:mobile`, `mobile:sync` and `mobile:android`. `release.sh` and the VPS
  deploys never build it.
- **App ID:** `live.tadreb.ecms.app` on both stores. The desktop keeps `live.tadreb.ecms`. The ID is permanent, so the
  owner confirms it.
- **Display name:** «ECMS Pro».

### 4.3 `capacitor.config.ts`

```ts
{ appId: 'live.tadreb.ecms.app', appName: 'ECMS Pro', webDir: 'dist/mobile/browser',
  server: { androidScheme: 'https' },            // origins: https://localhost (Android), capacitor://localhost (iOS)
  android: { allowMixedContent: false, webContentsDebuggingEnabled: false /* true only in debug builds */ },
  ios: { contentInset: 'never' },
  plugins: { CapacitorHttp: { enabled: false },  // the WebView fetch: SSE needs streaming; CORS is in place
             SplashScreen: { launchAutoHide: false }, Keyboard: { resizeOnFullScreen: true },
             FirebaseMessaging: { presentationOptions: ['alert', 'sound'] } } }
```

- **No `server.url` and no `allowNavigation`.**
- **The `index.html` CSP:** `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  connect-src 'self' https://*.ecms.tadreb.live https://ecms.tadreb.live <MEDIA_ORIGIN>; img-src 'self' data: blob:
  https://*.ecms.tadreb.live <MEDIA_ORIGIN>; media-src 'self' blob: <MEDIA_ORIGIN>; font-src 'self'; frame-src 'none';
  object-src 'none'; base-uri 'none'`.
  - `MEDIA_ORIGIN` is a build-time constant from the deploy config (the Spaces CDN).
  - Phase 9 adds its media origin here.
- **Android:**
  - `allowBackup="false"`, plus `dataExtractionRules` that exclude everything (S0: Capacitor's template sets `true`);
  - the default network security config (no cleartext, no user CAs).
- **iOS:**
  - ATS default;
  - `ITSAppUsesNonExemptEncryption = false`;
  - usage strings in AR and EN: `NSCameraUsageDescription` «يستخدم التطبيق الكاميرا لقراءة رمز بطاقة الطالب.» and
    `NSFaceIDUsageDescription` «لفتح التطبيق ببصمة الوجه.»

### 4.4 Plugins

The versions were checked on npm on 2026-10-20. Re-verify them at step 0 and pin exact versions.

| Package | Version | Use |
|---|---|---|
| `@capacitor/core`, `cli`, `android`, `ios` | 8.5.3 | runtime |
| `@capacitor/app` | 8.1.2 | `appUrlOpen` (links), state and resume (update gate, lock), back button |
| `@capacitor/preferences` | 8.0.1 | slot list (non-secret), settings, encrypted cache blobs |
| `@capacitor/network` | 8.0.1 | offline banner |
| `@capacitor/status-bar`, `@capacitor/splash-screen`, `@capacitor/keyboard` | 8.0.4 / 8.0.2 / 8.0.6 | chrome |
| `@capacitor/haptics`, `@capacitor/device` | 8.0.2 / 8.0.3 | scan feedback; `DeviceInfo.label`, OS version |
| `@capacitor/browser`, `@capacitor/app-launcher` | 8.0.5 / 8.0.1 | external https pages; `tel:` and `wa.me` |
| `@capacitor/share`, `@capacitor/filesystem` | 8.0.3 / 8.1.4 (8.1.5 too new at step 0) | receipt link sharing; chat media saves |
| `@capacitor/local-notifications` | 8.3.1 | Android channels; a foreground notice when needed |
| `@capacitor-firebase/messaging` | 8.5.2 (`firebase` ^12.6 peer, loaded lazily on web only) | FCM tokens and taps (D8) |
| `@capacitor-mlkit/barcode-scanning` | 8.2.1 | QR + CODE_128 scanning, continuous `startScan` (S0 decides iOS packaging) |
| `@aparajita/capacitor-secure-storage` | 8.0.1 | refresh tokens, cache keys, kiosk exit PIN hash |
| `@aparajita/capacitor-biometric-auth` | 10.0.0 | optional app lock |
| `@capacitor/privacy-screen` | 2.0.1 | **iOS only**: the app-switcher cover (S0: on Android it always sets `FLAG_SECURE`) |
| `@capacitor-community/keep-awake` | 8.0.1 | kiosk and scanning |
| `@capacitor/screen-orientation` | 8.0.2 | kiosk landscape lock |
| `@capawesome/capacitor-app-update` | 8.1.0 (optional; 8.1.1 too new at step 0) | Android in-app update flow for `force` |
| `@capacitor/assets` | 3.0.5 (dev) | icons and splash |
| `@ionic/angular` | 9.0.7 (or 8.8.19; 9.0.8 too new at step 0) | UI; `@ionic/angular-toolkit` 13.0.0 (dev) |
| `@jsverse/transloco` | 8.4.0 (web's) | i18n |
| `@fontsource-variable/rubik` | 5.3.0 (web's) | font |

No analytics, crash-reporting or ads SDK. No SQLite.

### 4.5 Theming

- **`packages/client/styles/_tokens.base.scss` (new)** holds the raw ECMS values with no `--tui-*` aliases:
  - colours: `--ecms-red #dc0022` (hover `#c4001f`, pressed `#a3001a`), `--ecms-charcoal #444444`, canvas `#F7F6F3`;
  - radii, the type scale, motion, and the dark values.
- **The web's `_tokens.scss`** `@forward`s it and keeps its Taiga aliases; the web stays byte-identical.
- **`apps/mobile/src/theme/ionic.scss`** maps the tokens to Ionic:
  - `--ion-color-primary` (red, with rgb, contrast `#fff`, shade and tint), `--ion-color-dark` (charcoal);
  - `--ion-background-color`, `--ion-text-color`, `--ion-border-color`;
  - `--ion-font-family: 'Rubik Variable', system-ui`;
  - the dark palette via `ion-palette-dark` on `<html>` (the `theme` setting: light, dark or system).
- **Mode:** `ios` on iOS, `md` on Android.
- **Logical CSS properties only;** a grep gate refuses `left` and `right`.
- **Numbers stay LTR** (`ltrNumber`), as on the web.

### 4.6 i18n

- **The loader is Transloco,** reading `/i18n/<scope>/<lang>.json`. `angular.json` copies the assets from
  `../web/public/i18n`, so the web's JSON is reused with no copy in git.
- **App-only strings** go in a new scope `app` (`apps/mobile/src/i18n/app/{ar,en}.json`).
- **`native-strings/{ar,en}.json`** feed `scripts/mobile/native-strings.mjs`, which writes:
  - `android/app/src/main/res/values{,-ar}/strings.xml`: the push loc-keys, channel names, app name;
  - iOS `{ar,en}.lproj/Localizable.strings` and `InfoPlist.strings`.
- **The Arabic lint** (`scripts/test/arabic-lint.spec.ts`) covers both new sources, with Egyptian MSA terms: «رقم المحمول», «المركز», «تسجيل الدخول».
- **Direction.** `<html dir lang>` follows the slot user's language (`settings/me` for staff, `PortalMe.lang`), and the
  device language before any sign-in.

### 4.7 The center picker and slots (`core/slots/**`, `features/picker/**`)

**A slot:**

```
{ key: `${tenantId}:${kind}`, tenantId, kind: 'staff'|'portal', mode?: 'kiosk', primaryHost, slug, nameAr, nameEn,
  deviceId (uuid v4, per slot), devicePublicId, userLabel, lastUsedAt, lock: boolean }
```

- **Storage.** The metadata goes in Preferences. The refresh token is in secure storage under `slot.<key>.rt`,
  `afterFirstUnlockThisDeviceOnly`, `sync: false`. At most 10 slots.
- **Adding a center:** type it, scan it, open a link, or find it (§2.8).
  1. `GET https://<host>/api/boot`.
  2. Then `primaryHost`; re-boot there, and require the same `tenant.id`.
  3. Show the name and logo.
  4. Pick a role: «أنا من فريق المركز» (shown when `app.mobile`) or «ولي أمر أو طالب» (shown when `portal.enabled`).
- **On every cold start of a slot,** boot runs before any refresh is sent. If `tenant.id` changed (a slug reused after
  a center was deleted), the slot is wiped and its tokens are never sent.
- **The switcher sheet** «تبديل المركز» lists the slots with their logos (an `<img>`, allowed by CORP); a long press
  offers «إزالة».

### 4.8 Sessions, HTTP, secure storage, biometric lock (`core/auth/**`, `core/http/**`)

**Sessions**

- `StaffSession` and `MobilePortalSession` implement the ports (§3).
- The access token lives in memory only.
- There is one refresh in flight per slot. A 401 `token_expired` triggers one refresh, then a retry.
- A failed refresh puts the slot in the signed-out state with its reason:
  - `refresh_reused` / `device_mismatch` → «تم إنهاء الجلسة على هذا الجهاز»;
  - `portal_no_access`;
  - `refresh_expired`.

**Interceptors, in this order:**

1. `api-base`: prefixes `https://<activeSlot.primaryHost>` on `/api/` URLs.
2. `client-headers`: adds `X-ECMS-Client`, `X-ECMS-Device` and `Accept-Language`.
3. `auth`: adds the Bearer token, handles refresh and retry, and maps 401, 402, 423 and 426.
4. `errors`: maps the error to an `ApiError`.

**Refresh-response loss.** The app keeps the old refresh token until the new one is written to secure storage, then
deletes it; the 120 s grace covers the window between.

**The biometric lock (optional, per slot):**

- It runs when the app returns after more than 5 minutes in the background, and at cold start.
- Failing it three times offers «تسجيل الخروج».
- It is a **UI gate**. The tokens stay readable to the app after the first unlock, and this limit is stated in the
  security notes.
- The default is off. The app suggests it after the first staff sign-in on an owner, admin or accountant account.

**Sign-out** calls `…/mobile/logout`, deletes the slot's secrets and encrypted cache, and keeps the slot metadata
unless «إزالة المركز» was chosen.

### 4.9 The update gate (`core/update/**`)

- **When it checks:** at cold start, and on resume when 15 minutes have passed since the last check. It calls
  `https://ecms.tadreb.live/api/public/app/version` (§2.10).
- **`soft`** shows a dismissible card once per launch: «يتوفر إصدار جديد» with «تحديث الآن» and «لاحقًا».
- **`force`** shows a full-screen wall with no dismiss, again on every resume. «تحديث» opens `storeUrl`, or the Android
  in-app update flow.
- **A 426 from any login** shows the same wall.
- **Failures are silent.**

### 4.10 Deep links (`core/links/**`)

The pure, spec'd parser `parseAppLink(url)` accepts **only** these URLs:

| URL | Action |
|---|---|
| `https://<label>.ecms.tadreb.live/portal/login#t=<token>` | Redeem the portal login link |
| `https://<label>.ecms.tadreb.live/app[/…]` | Open or add the center |
| `https://<label>.ecms.tadreb.live/app/pair#c=<code>` | **Only from the in-app scanner**, never from `appUrlOpen` |
| `ecmspro://center?h=<label>.ecms.tadreb.live` | Open or add the center; no other parameter is read |

**The checks:**

- Parsing uses `new URL()`, never `indexOf` (the moodleapp lesson).
- The scheme must be `https`, with no port, no userinfo, and a lowercase hostname under `.ecms.tadreb.live`.
- The label must match the slug regex and must not be in `RESERVED_SLUGS` (`admin`, `www`, …).
- The token must match `PORTAL_LINK_TOKEN_RE` and the code `PAIRING_CODE_RE`.
- Anything else is ignored.

**The confirmations:**

- A link always shows the center's name from boot before it acts: «تسجيل الدخول إلى بوابة <المركز>؟».
- After redeeming, the app shows the masked phone it signed in with, against login CSRF.
- Tokens are never logged or kept after use.

### 4.11 Push in the app (`core/push/**`)

**Registration**

- The app asks after the **first sign-in of a slot**, with a pre-prompt first: «فعّل الإشعارات لتصلك تنبيهات الحضور
  والدرجات». The Android 13+ runtime permission and the iOS prompt follow it.
- It then gets the FCM token and calls `PUT …/devices/current/push` on **every** signed-in slot. The install has one
  token, and each center keeps its own device row.
- `tokenReceived` re-registers everywhere.
- Signing out a slot clears that slot's registration.

**Channels.** Android channels are created at startup with localized names: `ecms_attendance`, `ecms_money`,
`ecms_groups`, `ecms_chat`, `ecms_system`, `ecms_portal`.

**Taps.** `data.s` → the slot (with the biometric gate), then `data.r` → a route (a table in `push-router.ts`; an
unknown route goes to that slot's notifications list).

**In the foreground.** The OS banner is suppressed (`presentationOptions` without alert while active, verified in S0).
The app shows an Ionic toast and refreshes its badges, and the SSE stream stays the live channel.

### 4.12 Shell and role tabs (`shell/**`)

**The tabs are computed from permissions, not role names** (roles are editable per center). `tab-registry.ts` is a
list of `TabDef {key, icon, labelKey, route, when(ctx)}`, with at most 5 tabs; the rest go under «المزيد».

| Tab | Shown when |
|---|---|
| الرئيسية (dashboard) | `report:finance` or owner, or a teacher-limited user (own sessions view) |
| الحضور | `attendance:mark` or `attendance:read` |
| الاستقبال (POS) | any of `POS_PERMS` |
| الطلاب | `student:read` and not teacher-limited |
| التذكيرات | `reminder:send` |
| المحادثات | boot `whatsapp.chat` and `chat:read` |
| الإشعارات | always (badge) |
| المزيد | always |

**The portal tabs:**

- «الأبناء»; with one child, it opens that child directly;
- «الإشعارات»;
- «المزيد»: devices, push preferences, language, privacy notice, «حذف حسابي في البوابة», sign-out.

**The kiosk** has no tabs (§4.15).

**The `learn` tab** is a registry entry with `when: ctx => !!ctx.boot.learning?.app` (the Phase 9 flag, `LearningBootFlags.app`:
Phase 9 D24 renamed `boot.lms`), hidden today. Its screens call `LEARN_PATHS` and use `LEARN_TID`
(`packages/shared/src/learning/{routes,testids}.ts`); a code identity signs in through `MOBILE_PATHS.portal.code`.

### 4.13 Staff screens

| Screen | Endpoints | Notes |
|---|---|---|
| Dashboard | `API.dashboard` | KPI tiles, today's sessions, overdue (money hidden from teacher-limited users) |
| Attendance day | `API.attendance.day` | session cards with `session-phase`; pull to refresh |
| Attendance sheet | `sheet`, `save`, `guestCheck`, `lesson`, `studentMarks`, `removeGuest` | `AttendanceSheetState` from client; big segmented status buttons; If-Match where the API uses it |
| Camera scan | ML Kit `startScan` with formats `QrCode` + `Code128`, continuous, a 1.5 s de-dupe per code | **Check-in mode:** `attendance.checkIn(sessionId)` per scan, with beep, haptics and a result chip. **Lookup mode:** `pos.lookup?q=` → the student card. Text goes through `normalizeScanText`. USB and Bluetooth wedge scanners work through `scan-router` |
| POS lookup and card | `pos.lookup`, `pos.student(id)` | `PosState` from client |
| Collect | `POST /api/payments` + `Idempotency-Key` | `CollectSubmission`; the key is made once per attempt and reused on retry; `payment-mismatch` handling |
| Receipt | `billing.receipt(id)` | «مشاركة الإيصال»: share `publicUrl` (Share sheet), or WhatsApp to the guardian (`wa.me` via App Launcher). No thermal printing in v1 |
| Students | `API.search('student')`, `pos.student(id)` | search, the card, call or WhatsApp the guardian |
| Reminders | `reminders.absences`, `dues`, `send`, `delivery`, `log` | one-click send when the center's WhatsApp is `api`, else a `wa.me` link |
| Chat | `CHAT_PATHS` (list, thread, send, media) | media fetched as blobs with Bearer → object URLs; image compression from client |
| Notifications | `notifications.list`, `read`, `readAll`, `stream`, `badges` | SSE while in the foreground (`sse.ts`); the push list on tap |
| More | `settings/me`, `auth/devices`, `change-password` | «أجهزتي», language, theme, app lock, about and version, help link, sign-out |

- **Read-only access** (402 `subscription_read_only`): a banner, with writes disabled.
- **`billing_only`:** a static screen, «اشتراك المركز يحتاج إلى مراجعة من لوحة المركز في المتصفح», with **no link or
  button** (D13).

### 4.14 Portal screens

| Screen | Endpoint |
|---|---|
| Children | `portal.children` |
| Overview | `student(id).overview` |
| Attendance | `…/attendance` (paged) |
| Marks | `…/marks` |
| Results | `…/results` |
| Exams | `…/exams` |
| Schedule | `…/schedule` |
| Fees | `…/balance` |
| Receipts | `…/receipts` |
| Notifications | `GET /api/portal/notifications` |
| Devices | `portal.sessions` |
| Notice | `me`, `me/notice` (403 `portal_notice_required` → the notice screen) |
| Push preferences | `push/prefs` |
| Erase | `me/erase` |

- **Sign-in:** phone (Maskito `01[0125]`), then a 6-digit OTP with SMS retriever / one-time-code autofill, or a link
  (§4.10).
- **The data** comes through `PortalApi` and `PortalData` from `packages/client`.
- **Errors** come from `portal-errors`. `portal_otp_unavailable` shows «اطلب رابط الدخول من المركز».
- **`student/:id/lms`** is shown as on the web. Phase 9 replaces it with «learn».

### 4.15 Kiosk tablet mode (`features/kiosk/**`)

**Entering it.** A slot with `mode='kiosk'` boots straight into `kiosk-shell`:

- full screen with the status bar hidden;
- keep-awake on and the orientation locked to landscape;
- the privacy cover off.

**Scanning.**

- The camera scans continuously; front or back is chosen at pairing.
- USB and Bluetooth wedge scanners work too.
- `KioskState` from client calls `API.kiosk.checkIn`. The kiosk's whitelist answer shows the first name, the group and
  the time.
- Sounds and haptics accompany each result.
- Offline, it shows «لا يوجد اتصال بالإنترنت»; there is no queue.

**Exiting.** «إنهاء وضع الحضور الذاتي» is a 3-second press on the logo, then the **exit PIN**:

- 6 digits, chosen on the tablet at pairing;
- PBKDF2-hashed in secure storage;
- 5 failures lock the exit for 15 minutes.

A lost PIN means revoking the device from the web, which signs the tablet out.

**OS locking.** The help center (P8-R) explains Android screen pinning and iOS Guided Access.

### 4.16 Offline, caching, errors (`core/cache/**`, `ui/**`)

**Online-first.** These GETs are cached per slot: dashboard, day, children, overview, the first page of attendance
history, the notifications page, the students search.

- **Encryption:** AES-GCM via WebCrypto, with a per-slot key in secure storage; the blobs live in Preferences.
- **Limits:** 7 days at most and 2 MB per slot.
- **Clearing:** on sign-out and on slot removal.

**Offline.** The `Network` plugin drives a banner, «غير متصل، آخر تحديث 10:42», and the cached views. Writes are
disabled with «يتطلب هذا الإجراء اتصالًا بالإنترنت».

**Errors.** `ApiError {code, message: L}` → the bilingual server message.

| Answer | What the user sees |
|---|---|
| 429 | «حاول مرة أخرى بعد …» (from `Retry-After`) |
| 423 | «المركز موقوف» |
| 5xx | «حدث خطأ» with «إعادة المحاولة» |
| Timeout | a retry; the payment retries with the same Idempotency-Key |

`ui/problem` renders every state with an icon, text and an action.

### 4.17 Accessibility and RTL

- Touch targets are at least 44 × 44.
- Every icon button gets an Arabic `aria-label`.
- Ionic dynamic type (`--ion-dynamic-font`) respects the system font size.
- `prefers-reduced-motion` turns animations off.
- Contrast is AA: red `#dc0022` on white is about 5:1.
- Status chips carry text, never colour alone.
- Haptics follow the OS setting.
- Screen-reader passes run with TalkBack and VoiceOver in Arabic (device QA, §9).
- Mirrored chevrons come from Ionic's RTL support, with no physical CSS.

### 4.18 The Phase 9 seam: `learn` and capture blocking

**Routes.** `features/learn/` is an empty lazy route, `learn/**`, with a `canMatch` on the boot flag. The tab registry
(§4.12) and the CSP `media-src` placeholder are ready.

**The local plugin `apps/mobile/plugins/capture-guard`** (npm workspace package `@ecms/capacitor-capture-guard`, about
200 lines). Phase 8 ships it and uses only `setRecentsHidden`; Phase 9's player uses the rest. Its API:

```ts
setSecure({enabled}): Promise<{applied: boolean}>;          // Android FLAG_SECURE (ref-counted); iOS → {applied:false}
setRecentsHidden({enabled}): Promise<void>;                 // Android 13+ setRecentsScreenshotEnabled(false); iOS cover on resign-active
getState(): Promise<{captured, secureSupported, captureDetectSupported}>;
addListener('captureChanged', ({captured}) => …);           // iOS UIScreen.capturedDidChangeNotification / isCaptured;
                                                            // Android 15+ WindowManager.addScreenRecordingCallback
addListener('screenshotTaken', () => …);                    // iOS userDidTakeScreenshotNotification; Android 14+ ScreenCaptureCallback
```

- The native sources are `android/src/main/java/live/tadreb/ecms/captureguard/CaptureGuardPlugin.kt` and
  `ios/Sources/CaptureGuardPlugin/CaptureGuardPlugin.swift`, with a `Package.swift`.
- The web implementation answers `{applied:false}` and fires no events.
- **`core/platform/capture-guard.ts`** wraps it in a `ProtectedSurface` service: enter/leave reference counting, and a
  `captured` signal the player uses to blank itself.
- `@capacitor/privacy-screen` covers the app-switcher on iOS in Phase 8; on Android `setRecentsHidden` does (S0:
  privacy-screen 2.0.1 always sets `FLAG_SECURE` there). The local plugin exists because no maintained plugin exposes
  capture events.

## 5. Desktop (`apps/desktop`, WP P8-D)

### 5.1 Fixes (version 0.2.0)

1. **`lib.rs` `open_center`:**
   - a `Tenant` opens **`https://<host>/admin`**;
   - a `Platform` opens the **console origin** (`https://admin.ecms.tadreb.live/`).
2. **`center.rs`:**
   - `BootBody` reads `surface`, `siteOrigin`, `consoleOrigin` and `primaryHost` (all optional).
   - A boot with `surface: "site"` maps to the console origin, which is re-checked.
   - `PLATFORM_HOST` stays the internet probe. A new `CONSOLE_HOST = "admin.ecms.tadreb.live"` is added.
   - The normalizer maps `admin` and `ecms.tadreb.live` to the console.
   - Tests: the unit cases plus `tests/live_boot.rs` (demo, the marketing host, the admin host).
3. **`recent.rs`:** a store `version` field (2). On load, an entry whose host is `ecms.tadreb.live` and kind
   `platform` becomes `admin.ecms.tadreb.live`; duplicates are merged and the zoom kept.
4. **`ui/app.js` and README:** the «لوحة تحكم المنصة» label points at the admin host; the texts are updated.
5. **`tauri.conf.json`:**
   - `macOS.minimumSystemVersion: "13.0"`;
   - the main window gets `"backgroundThrottling": "disabled"`, and pop-ups get it in code, so the SSE and timers keep
     running on macOS 14+;
   - **`freezePrototype`**: one QA pass of the staff app inside the shell (login, POS, attendance, chat, Excel
     export, receipt print). Any breakage sets it to `false`, with the reason in the README. The picker has no
     third-party code, so the loss is small.
6. **`nav.rs`, payments:** while the center page navigates top-level to an `https` host in `FAWRY_REDIRECT_HOSTS`, the
   shell enters **payment mode**.
   - In payment mode, any https top-level navigation is allowed in-app (bank 3DS pages). Remote pages have no IPC
     anyway.
   - The window title shows the host.
   - The mode ends when the center origin loads again, or after 15 minutes.
   - Unit tests cover it.
7. **`scripts/desktop-version.mjs <x.y.z>`** writes the three version files (`tauri.conf.json`, `Cargo.toml`,
   `package.json`). CI fails if they differ from the tag.

### 5.2 Auto-update (`tauri-plugin-updater` 2.14)

- **Keys.** `tauri signer generate -w ~/.ecms-secrets/desktop/updater.key` (with a password).
  - The public key goes in `plugins.updater.pubkey`.
  - The private key and its password go in GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` and `_PASSWORD`, in the
    `release` environment with required reviewers.
  - Two offline copies are kept (the owner's password manager and an encrypted USB key).
  - **Losing the key ends auto-update for every installed copy**, so §7 lists its custody.
- **Config:**
  - `bundle.createUpdaterArtifacts: true`;
  - `plugins.updater: { pubkey, endpoints: ["https://ecms.tadreb.live/downloads/latest.json"], windows: { installMode: "passive" } }`.
- **`update.rs` (new):**
  - It checks 10 s after launch, then every 6 hours, and from the menu item «التحقق من التحديثات». The check runs in
    Rust only; the picker capability is unchanged.
  - It downloads in the background, then shows a native dialog (`tauri-plugin-dialog`): «تم تنزيل الإصدار X. إعادة
    التشغيل الآن؟» with «إعادة التشغيل الآن» and «لاحقًا».
  - On Windows, the passive installer runs only after the user accepts, because it closes the app.
  - Then `app.restart()`.
- **Caddy `(downloads)`:** `@nolatest path /latest.json` with `not file` answers **204**, which the updater reads as
  «no update»; `Cache-Control: no-cache` for `latest.json`.
- **`scripts/desktop-manifest.mjs`:**
  - it accepts the `.sig` files (read, not published) and the macOS `ECMS Pro.app.tar.gz`, renamed
    `ecms-pro-<ver>-universal.app.tar.gz` with the version taken from the `.dmg`;
  - `--updater` writes `latest.json`:
    `{version, notes, pub_date, platforms: {"windows-x86_64": nsis setup, "darwin-aarch64" and "darwin-x86_64": the
    universal .app.tar.gz, "linux-x86_64": the AppImage}}`, with each `signature` read from its `.sig`;
  - P8-D verifies the per-installer keys (`windows-x86_64-nsis`, …) and the `.deb` updater support in the plugin's
    docs. `.deb` users update from the download page unless the plugin supports it.
- **`scripts/publish-desktop.sh`:**
  - `check_stage` and `ONLY` allow `latest.json` and `*.app.tar.gz`;
  - the order is installers and updater artifacts, then `latest.json`, then `manifest.json`, then the prune;
  - the prune **keeps the previous version**, for clients that read `latest.json` just before the swap;
  - the post-check also compares the live `latest.json` version.
- **Test before announcing:** publish 0.2.0, then **0.2.1** to a staging folder, and verify that 0.2.0 updates itself
  on Windows, macOS and Linux (AppImage).

### 5.3 Signing

**Windows**

- **Superseded (2026-10-30, docs/OPS.md §20):** SSL.com eSigner is the route; Azure's public-trust countries don't include Egypt. As first planned: **the preferred route is Azure Trusted Signing** (`bundle.windows.signCommand` with `trusted-signing-cli`; secrets
  `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`, plus the endpoint, account and profile).
  **Eligibility for an Egyptian entity is an owner check:** Microsoft has limited public trust to certain
  jurisdictions.
- **The fallback is an OV certificate with cloud signing:** SSL.com eSigner (CodeSignTool in `signCommand`) or Certum
  SimplySign. Since 2023, hardware-token-only certificates cannot sign in CI.
- **EV no longer bypasses SmartScreen,** so OV is enough. Reputation builds with downloads.
- **What gets signed:** the app exe and both installers (NSIS and MSI), with RFC 3161 timestamps.

**macOS**

- A **Developer ID Application** certificate (under the same Apple Developer account as iOS).
- The secrets: `APPLE_CERTIFICATE` (base64 .p12), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_TEAM_ID`.
- **Notarization** uses the App Store Connect API key: `APPLE_API_ISSUER`, `APPLE_API_KEY`, and `APPLE_API_KEY_PATH`
  written from the `APPLE_API_KEY_P8` secret.
- Hardened runtime; the Tauri bundler notarizes and staples.

**Linux:** unsigned packages. `SHA256SUMS` is published and may later be signed with minisign or GPG.

### 5.4 Workflow (`.github/workflows/desktop.yml`)

- **A Linux job** on `ubuntu-22.04` (an older glibc for compatibility):
  - `apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`;
  - `--bundles deb,appimage`.
- **Environment `release`** (owner approval) holds the signing and updater secrets. Manual runs without a tag build
  unsigned artifacts only.
- **The artifacts** add `*.sig` and `*.app.tar.gz`.
- **A step "versions equal tag"** runs `scripts/desktop-version.mjs --check`.
- **The draft release text** says «موقّع» when signed.

### 5.5 Releasing

1. Tag `desktop-v0.2.0`, approve the `release` environment, and download the artifacts into `dist-desktop/0.2.0/`. Never
   the v0.1.0 files.
2. `bash scripts/publish-desktop.sh dist-desktop/0.2.0 --dry-run`, then `--yes`.
3. **A web release:** `DESKTOP_DOWNLOADS_ENABLED = true` (`menu.ts`). This shows «تطبيق الكمبيوتر» in the menu and on
   login.
4. **The CMS:** the «تطبيق الكمبيوتر» feature page and the `/download` copy, real and true to the code (signed,
   auto-update, Windows 10+, macOS 13+, Linux deb and AppImage). It ships through `cms-sync --dry-run` then `--apply`,
   which touches untouched items only, then a rerun that must show everything unchanged.

### 5.6 The Phase 9 seam: protected windows

- **`src/protect.rs` (new)** holds `PROTECTED_PATH_PREFIXES: &[&str]`. Phase 9 D24 asks for
  `['/portal/learn/play/']` (its player's own window; inert until Phase 9 P2 serves that path): P8-D sets it. Phase 9 D24
  also asks the picker for a «دخول الطلاب» entry (the center's `/portal/login`, the code sign-in included) — P8-D.
- **`open_popup`** builds a pop-up whose URL path matches with `.content_protected(true)` and a fixed title. On Linux,
  this is a no-op.
- **The rule:** the player opens in its own same-center window (`window.open`), so SPA route changes never need IPC.
  The shell decides alone.
- **The alternative, rejected:** a `remote` capability granting one `set_capture_protection` command to the center
  origin. It would break the "no IPC for remote pages" model.
- **Phase 9 may also** append ` cp/1` to the shell's user agent as a UX hint. It is never a server trust signal.

## 6. Mobile build and release (WP P8-R)

### 6.1 Android locally

`scripts/mobile/android.sh {debug|release}`:

1. Exports `JAVA_HOME=<JDK 21>` (this machine: `/usr/lib/jvm/java-21-openjdk-amd64`; installs Temurin 21 only if missing; prints the path) and
   `ANDROID_HOME=$HOME/Android/Sdk`.
2. `sdkmanager "platforms;android-36" "build-tools;36.0.0"` (the Capacitor 8 targets, verified in S0).
3. `npm run build -w @ecms/mobile`, then `npx cap sync android`.
4. `./gradlew assembleDebug` or `bundleRelease`.

Release signing reads `~/.ecms-secrets/android/{upload.jks,keystore.properties}`, never the repo. Device QA uses
`adb install -r`.

### 6.2 Android CI (`.github/workflows/mobile-android.yml`)

- **Triggers:** `workflow_dispatch` and tag `mobile-v*`.
- **Steps:**
  1. `setup-node` (`.nvmrc`), `npm ci --no-audit --no-fund`;
  2. `setup-java` temurin 21;
  3. `android-actions/setup-android`;
  4. the web build, `cap sync`;
  5. decode `ANDROID_UPLOAD_KEYSTORE_B64` (with `_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `_KEY_PASSWORD`) and
     `GOOGLE_SERVICES_JSON_B64`;
  6. `./gradlew bundleRelease`;
  7. upload the artifact;
  8. on a tag in the `release` environment: `r0adkll/upload-google-play` to the **internal** track with
     `PLAY_SERVICE_ACCOUNT_JSON`.
- `versionCode` is the CI run number + 10000.

### 6.3 iOS CI (`.github/workflows/mobile-ios.yml`)

- **The runner:** `macos-15` (or newer) with the newest stable Xcode (`maxim-lobanov/setup-xcode`). The App Store needs
  the current SDK.
- **Steps:**
  1. npm ci, the web build, `npx cap sync ios`;
  2. `pod install` if S0 kept CocoaPods;
  3. decode `GOOGLE_SERVICE_INFO_PLIST_B64`;
  4. fastlane: `build_app` (gym, automatic signing with the App Store Connect API key `ASC_KEY_ID`, `ASC_ISSUER_ID`,
     `ASC_KEY_P8_B64`, `APPLE_TEAM_ID`; cloud-managed distribution certificate), then `upload_to_testflight`.
- **Files:** `apps/mobile/ios/fastlane/{Fastfile,Appfile}` (committed, no secrets).
- **The build number** is the run number.
- **Cost:** GitHub bills macOS minutes at 10×. See the owner items.

### 6.4 Signing assets and IDs

| Asset | Where | Who |
|---|---|---|
| Bundle / package ID `live.tadreb.ecms.app` | Apple: Identifiers (Push, Associated Domains); Play: the app | owner, from the plan |
| iOS distribution | cloud-managed via the API key (no .p12 in CI); provisioning App Store profile, automatic | CI |
| APNs auth key (.p8) | uploaded to **Firebase** (Cloud Messaging → APNs) | owner |
| Android upload key | `upload.jks`: offline + GitHub secret | owner and lead |
| App signing key | **Play App Signing** (Google holds it); its SHA-256 goes in `assetlinks.json` | Play Console |
| Firebase configs | `google-services.json`, `GoogleService-Info.plist` from CI secrets (public identifiers, but kept out of git; the API key restricted to the package and bundle in Google Cloud) | owner |
| Desktop updater key, Developer ID, Windows signing | §5.2, §5.3 | owner |

### 6.5 Versioning, icons, native strings

- **The version** is semver in `apps/mobile/package.json`. `scripts/mobile/version.mjs` writes `versionName` and
  `CFBundleShortVersionString`; the CI sets the build numbers.
- **The icons and splash** come from `resources/` through `npx capacitor-assets generate` (owner-approved artwork,
  starting from `apps/web/public/brand/mark-1024.png`, with an Android adaptive icon).
- **`native-strings.mjs`** (§4.6) generates the push strings: `push_s_<kind>_t` / `push_s_<kind>_b` (staff) and
  `push_p_<kind>_t` / `push_p_<kind>_b` (portal; the kind's dots → underscores: Android resource names; @ecms/shared
  `pushLocKey`) for every kind in
  `STAFF_PUSH_KINDS` and `PORTAL_PUSH_KINDS`. A spec fails when a kind lacks a string in either language.
  - Example: `push_p_attendance_absent_t` «الحضور», `push_p_attendance_absent_b` «تم تسجيل غياب في حصة اليوم. افتح
    التطبيق للتفاصيل.»

### 6.6 Store listings

**Texts.** `docs/design/copy/app-store/{ar,en}.md` hold the listing texts:

- the name «ECMS Pro»;
- the iOS subtitle, 30 characters: «إدارة المراكز التعليمية»;
- the Play short description, 80 characters, and the full description, 4,000;
- the iOS keywords, 100 characters;
- the "what's new" text;
- the support URL (the help center) and the privacy URL.

Every claim must be true to the code, the Arabic is MSA, and there are no testimonials and no counts.

**Screenshots** come from the Phase 7 pipeline (`docs/SHOWCASE.md`) on the fictitious «مركز النور التعليمي» (`alnour`):

- new projects in `e2e/showcase/showcase.config.ts`: `app-iphone` (1320 × 2868), `app-ipad` (2064 × 2752, kiosk and
  staff), `app-android` (1080 × 2400), `app-android-tablet`;
- the app's web build is served on the showcase stack with `MOBILE_DEV_ORIGINS`;
- `?ionic:mode=ios|md`;
- `prepare.ts` adds a clean status bar;
- the AR and EN sets go to the owner for approval.

**Privacy policy.** The CMS legal page gets an app section: the data, the device token, push via Google and Apple, no
tracking, and deletion (the portal self-erase, or the center for staff). The lawyer reviews it.

**Play Data safety:**

- Collected: name, phone, "other info" (education records and payments), device or other IDs (device id, FCM token).
- Purposes: app functionality and account management.
- Encrypted in transit; deletion possible.
- **No data shared** (Google and Apple act as service providers).
- No ads, no analytics.

**Apple App Privacy:** the same categories, *linked to the user, not used for tracking*. No ATT prompt.

**Rating and audience:**

- IARC questionnaire: users communicate (chat is staff ↔ guardians through WhatsApp).
- Target audience: **13+** (guardians and secondary students), an owner and legal decision (§11). Under-13s would bring
  the Families policy.
- iOS age rating 4+, not «Made for Kids».

**App Review notes:**

- a staff account on a dedicated fictitious review center;
- a portal test number with a **fixed review code** (`APP_REVIEW_TENANT`, `APP_REVIEW_PHONE`, `APP_REVIEW_CODE` env):
  honoured only on that center, logged, rate-limited, alerted (owner decision, §11);
- the kiosk pairing steps;
- a statement that no payments happen in the app.

### 6.7 Staged rollout

| Store | Stages |
|---|---|
| **Play** | Internal (≤ 100 testers, instant) → closed testing (a **personal** developer account needs 12 testers for 14 days before production; an **organization** account does not) → production with a staged rollout: 10% → 50% → 100%, halted on a crash or a regression |
| **Apple** | TestFlight internal → external (beta review) → App Store review → manual release; updates use the 7-day **phased release** |
| **Server** | Widening `apps.mobile` from the pilot list to `allCenters` is a separate, reversible step |

## 7. Security review points

| Point | Design | Verified by |
|---|---|---|
| **Token storage** | Refresh tokens only in the Keychain (`afterFirstUnlockThisDeviceOnly`, no iCloud sync) or AndroidKeyStore AES-GCM; access tokens in memory; never in Preferences, URLs, logs or analytics; per slot; wiped on sign-out; `allowBackup=false` | Unit spec on the storage adapter; device QA: a backup and restore has no session |
| **No shared secret in the bundle** (the moodleapp lesson: Odoo keys in its bundle) | The app holds **no** API key or secret; every call is per user. The Firebase configs are public identifiers, key-restricted. The FCM server credential is sealed on the VPS only | `scripts/test/mobile-bundle-secrets.spec.ts` greps `dist/mobile` and the native projects for private-key, `secret`, `Authorization:` literals, sealed `v1.` values and the service-account fields |
| **Certificates and keys** | Upload key + Play App Signing; cloud-managed iOS distribution; an ASC API key with the least role able to upload; the updater key in a protected environment + two offline copies; Windows signing through cloud HSM credentials in the `release` environment | Lead checklist at R2 and R3 |
| **CORS and Origin** | Two origins, no credentials; no decision depends on Origin; the cookie endpoints still refuse app origins; `MOBILE_DEV_ORIGINS` refused in production | HTTP specs (preflight, error headers, a cookie endpoint gets 403 with a Capacitor origin) |
| **Device binding and revocation** | Per-slot device ids, hashed; mismatch → family revoked; the guard checks family + device live; the absolute caps | Integration specs for every row of the §2.4 matrix |
| **Deep-link validation** | `parseAppLink` (strict `URL`, host and slug allowlist, reserved labels refused, path allowlist, token regexes); confirmation before acting; tokens only in the fragments of verified https links; pairing codes only from the in-app scanner; the custom scheme carries no secrets | Fuzz corpus spec (look-alike hosts, userinfo, ports, punycode, encoded `#`, `ecms.tadreb.live.evil.com`) |
| **Push payload privacy** | Loc-keys + ids only; `visibility: PRIVATE`; re-check at send time; tokens never returned by any API; cleared on sign-out and revoke; quiet hours for the portal | Spec on `fake-fcm` bodies: no Arabic letters, digits ≥ 4 only in id fields, no `+20`, no `@` |
| **Rate-limit bypass by device rotation** | Every per-device counter has an IP ceiling; the per-phone and per-center caps are unchanged | Specs: 50 device ids from one IP stop at the IP ceiling |
| **Jailbreak / root** | No detection or blocking in Phase 8 (false positives, little value); server-side revocation and short tokens are the defence. Play Integrity / App Attest are planned for the kiosk and the Phase 9 player | Decision recorded |
| **Screenshots of sensitive screens** | The app-switcher cover is always on (`@capacitor/privacy-screen` on iOS / `setRecentsHidden` on Android). **No `FLAG_SECURE` by default**: staff share receipts by screenshot. `FLAG_SECURE` is reserved for the Phase 9 player through `capture-guard` | Device QA |
| **WebView hardening** | Strict CSP, no remote navigation, external links only through Browser / App Launcher with a scheme allowlist (`https`, `tel`, `wa.me`, `mailto`); WebView debugging off in release; no `eval` | Release-build check in device QA |
| **Store payment rules** | No checkout, link or price of the ECMS subscription in the app; `billing_only` shows static text | Review checklist |
| **Kiosk** | Kiosk-only accounts; 80-bit single-use codes, 10 minutes, hashed; immediate revoke; exit PIN | Integration specs |
| **Logs** | Paths only; `refreshToken` never in an error body; the request id only | Production-mode log spec (the A6 pattern) |
| **Supply chain** | Exact pinned versions; first-party, capawesome and aparajita plugins only; no analytics, ads or crash SDK; `npm ci --ignore-scripts` where the build allows it | Lockfile review in P8-Q |
| **Desktop** | No IPC for remote pages (unchanged); updater signatures; payment mode limited in time and shown in the title; `freezePrototype` decided by QA | Rust unit tests + manual QA |

## 8. Work packages

**Step 0 (the lead, `p8-0`, from the int HEAD after cart go-live)**, recorded in CONTRACTS «Phase 8 — step 0»:

1. **`packages/shared/src/mobile.ts` (new, exported from the index):**
   - constants: `MOBILE_APP_ORIGINS`, `MOBILE_CLIENT_HEADER`, `DEVICE_HEADER`, `MOBILE_CLIENT_RE`, `PAIRING_CODE_RE`;
   - `mobileAudience(kind, tenantId)` and `MOBILE_LIMITS` (all numbers in §2.1, §2.11);
   - zod schemas and types: `DeviceInfo`, `MobileLoginRequest`, `MobileRefreshRequest`, `MobileLogoutRequest`,
     `MobileAuthResponse`, `MobilePortalOtpRequest`, `MobilePortalVerifyRequest`, `MobilePortalLinkRequest`,
     `MobilePortalAuthResponse`, `KioskPairRequest`, `KioskPairingCreateResponse`, `StaffDeviceDto`,
     `PushRegisterRequest`, `PushData`, `PortalPushPrefs`, `PortalNotificationItem` / `Page`, `AppVersionQuery`,
     `AppVersionDto`, `AppFoundCenter`;
   - the push kinds: `STAFF_PUSH_KINDS`, `PORTAL_PUSH_KINDS` with category, TTL and route key, and
     `PUSH_ROUTES`;
   - the error table `MOBILE_ERRORS` (bilingual MSA): `mobile_disabled`, `mobile_client_required`,
     `device_mismatch`, `refresh_expired`, `app_update_required`, `pairing_required`, `pairing_invalid`,
     `pairing_not_kiosk`, `push_unavailable`.
2. **`api.ts`:** `BootResponse.primaryHost` and `app`.
3. **`routes.ts`:** `API.mobile.*`, `API.auth.devices.*`, `API.users.devices / kioskPairing`,
   `API.portal.{mobile,notifications,push,erase}`, `API.publicApp.*`. *(Done as lazy constants outside `API` —
   `MOBILE_PATHS`, `DEVICE_PATHS`, `PORTAL_APP_PATHS` in `mobile-routes.ts` — the Phase 5 / 9 precedent: `API` is in the
   staff app's initial bundle.)*
4. **`platform-settings.ts`:**
   - `AppsSettingsSchema {mobile: {allCenters, tenantIds}, push, directory}` (default all off);
   - `AppReleaseSettingsSchema`;
   - `PLATFORM_SECRET_KEYS` + `fcm.service_account`.
5. **`commerce.ts`:** OTP purpose `app_find_center` and its `OTP_LIMITS` row.
6. **`testids.ts`:** the mobile ids. *(Done as lazy `MOBILE_TID` / `APP_WEB_TID` in `mobile-testids.ts`.)*
7. **API scaffolding:**
   - `auth/decorators.ts` `MobileApi()` (key `ecms:mobile`);
   - **both migrations' full DDL** + `tenant.schema.ts` / `platform.schema.ts` tables (§2.12), so no WP edits a
     migration;
   - the env keys `MOBILE_DEV_ORIGINS`, `FCM_API_BASE`, `GOOGLE_TOKEN_URL` and the `APP_REVIEW_*` keys in
     `config/env.ts` + `deploy/api.env.example`;
   - ports for each WP's worktree (proposed `337x`; the lead confirms they are free). *(Assigned at step 0: API
     3440–3452, web 4440–4452, fake Odoo 3540–3552, site 3640–3652, door 4640–4652 — CONTRACTS «Phase 8 — step 0».)*
8. **Gates:** shared builds, the typecheck, and the migrations applied on a copy of production's state (expand-only,
   with a rerun showing no change).

| WP | Owns (exclusive) | Depends | Gate | Size |
|---|---|---|---|---|
| **P8-S spike** | branch `p8-spike` (throwaway), the CONTRACTS «S0» record | — | §4.1 checklist on a real Android device + an iOS simulator CI run | S–M |
| **P8-C client** | `packages/client/**`, the moved web files, web import lines, `apps/web/src/app/app.config.ts` (port providers), `apps/web/tsconfig*.json`, `apps/web/src/styles/_tokens.scss` (`@forward`), root `vitest.config.ts`, `scripts/codemod-client-imports.mjs` | step 0 | §3 gates; web bundle ±1 KB; full e2e core suite | M |
| **P8-A1 staff mobile auth** | `auth/mobile/**`, `auth/devices.controller.ts`, `auth/guards/{jwt-auth,mobile-gate,throttler}.guard.ts`, `auth/{token.service,refresh-tokens,session-stores,auth.module}.ts`, `core/http/{cors,app-setup}.ts`, `modules/users/user-devices.controller.ts` + pairing, `modules/notifications/{stream-auth,hub}.ts`, `test/auth/**` (inventory snapshot), `test/mobile/staff-*.spec.ts` | step 0 | the §2.4 matrix specs, CORS specs, inventory, `refresh-family` regressions green | L |
| **P8-A2 portal mobile** | `portal/auth/mobile/**`, `portal/portal-auth.guard.ts`, `portal/portal-token.ts`, `portal/auth/{limits,sessions,device,portal-me.controller,portal-staff.service}.ts`, `portal/data/portal-erase.ts`, `commerce/otp/{otp-policy,otp.service}.ts` (device key), `test/portal/mobile-*.spec.ts` | step 0; A1 for `MobileGateGuard` (lands first; A2 rebases) | every portal spec unchanged + mobile specs (limits table, link, erase) | M–L |
| **P8-A3 push** | `modules/push/**`, `portal/data/portal-notifications.controller.ts`, `cli/push-credentials.ts`, `test/fakes/fake-fcm.ts`, the one-line hooks in `modules/notifications/bus.ts`, `whatsapp/chat/chat-live.ts`, `attendance-sweep.job.ts`, `attendance.service.ts`, `pos/kiosk.ts`, the marks publish, `groups/sessions.ts`, `billing/payments.ts` (each a small separate hunk), retention jobs | step 0; A1 (devices), A2 (portal devices) | fake-fcm e2e: enqueue → send → token cleanup; payload privacy spec; re-check drops; quiet hours; no-op when off | L |
| **P8-A4 discovery and public** | `commerce/signup/app-find-center.ts`, `platform/app-release.controller.ts`, `auth/boot.controller.ts`, `modules/settings/center-logo.controller.ts`, `deploy/caddy/common.caddy` (well-known hunk) + `deploy/caddy/static/well-known/*` (templates; real IDs at R3), `packages/shared/src/site/paths.ts` (APP_LINK_PATHS), `scripts/test/caddy*.spec.ts`, `e2e/mobile-api.spec.ts` (front door: preflight through Caddy, well-known content types) | step 0, A1 | boot byte-identity when off; desktop `live_boot` still parses; Caddy validate | M |
| **P8-A5 directory (optional)** | `platform/app-directory/**`, the directory branch of `app-find-center.ts` (after A4) | A4; the owner's and lawyer's yes | job diff spec; HMAC only; OFF by default | S–M |
| **P8-W web** | `features/settings/my-settings.*` («أجهزتي»), the user form devices panel + kiosk pairing dialog (QR), `features/admin/settings/apps.section.ts` in `platform-settings.page.ts` (console: `apps`, `app_release`), `features/app-landing/**` (`/app`, `/app/pair`), center settings «تطبيق المحمول» section (printable poster QR), i18n scopes + the Arabic lint, e2e `devices.spec.ts`, `kiosk-pairing.spec.ts`, `admin-apps.spec.ts` | step 0, C; A1 for live e2e | e2e green; axe 0 serious; everything hidden while `boot.app` is absent | M |
| **P8-M1 mobile foundation** | `apps/mobile/**` except `features/{staff,portal,kiosk}`; `plugins/capture-guard/**`; root `package.json` scripts; `scripts/mobile/{native-strings,version}.mjs` | S, C, step 0 | vitest (slots, links fuzz, update gate, interceptors, refresh-retry, cache crypto); browser e2e of picker + both sign-ins against the stack | L |
| **P8-M2 staff screens** | `apps/mobile/src/app/features/staff/**` | M1, A1 | browser e2e of every §4.13 screen (Chromium + WebKit, 390 × 844); Android device check of camera scan | L |
| **P8-M3 portal screens** | `apps/mobile/src/app/features/portal/**` | M1, A2, A3 (notifications) | browser e2e of §4.14 + the notice and erase flows | M |
| **P8-M4 kiosk** | `apps/mobile/src/app/features/kiosk/**` | M1, A1 (pair) | e2e pairing → scan (mocked camera) → exit PIN; tablet device QA | S–M |
| **P8-D desktop** | `apps/desktop/**`, `.github/workflows/desktop.yml`, `scripts/{publish-desktop.sh,desktop-manifest.mjs,desktop-version.mjs}`, `deploy/caddy/files.caddy` (`latest.json` 204), `scripts/test/desktop-*.spec.ts`, `apps/desktop/README.md` | — (independent; the console-host facts only) | `cargo test` + clippy; manifest specs; signed CI artifacts; the 0.2.0 → 0.2.1 update rehearsal | M |
| **P8-R release engineering** | `.github/workflows/mobile-{android,ios}.yml`, `apps/mobile/ios/fastlane/**`, `scripts/mobile/android.sh`, `scripts/test/mobile-bundle-secrets.spec.ts`, `e2e/showcase/**` (app projects), `docs/design/copy/app-store/**`, `docs/MOBILE.md`, the CMS legal and help hunks (app section, kiosk pinning article) | M1 (buildable), S | AAB and IPA build in CI; the TestFlight upload dry run; screenshot sets generated | M |
| **P8-Q integration** | branch `p8-int`: merges, gates, adversarial review, docs §2.14 (`SAAS-PLAN`, `SAAS-DESIGN`, `PORTAL.md`, `PRIVACY.md`, `OPS.md`), device QA matrix runs, rollout rehearsals | all | §9 gates | M |

**Order:** step 0 → S and C and A1 and D, in parallel → A2, A4 and W → A3 and M1 → M2, M3, M4 and R → Q.

**Shared-file etiquette:**

- `config/env.ts` and `api.env.example` are written at step 0 only.
- The migrations and schemas are step 0 only. A WP that needs a column asks the lead, who adds a hunk and records it.
- `bus.ts`, the producers and `chat/*` take A3's one-line hooks as small separate hunks, listed in CONTRACTS.
- `common.caddy` gets A4's well-known hunk only; `files.caddy` gets D's `latest.json` hunk only.
- `apps/web` is split: C does the moves, W the new screens. W starts after C merges.
- Every cross-WP edit is recorded in CONTRACTS «Phase 8 — <WP>».

## 9. Rollout and verification gates

The backup runs before every code step. Never build on the VPS.

1. **R1: API + web, inert.**
   - What ships: migrations, mobile endpoints (404 `mobile_disabled`), CORS, CORP, boot `primaryHost`, portal links on
     the primary host, the version endpoint (`app_release` empty → `ok`), the console `apps` page, and the devices UI
     (web sessions only while `boot.app` is absent).
   - Probes:
     - an `OPTIONS` from `capacitor://localhost` → 204 with `ACAO`;
     - `POST /api/auth/mobile/login` → 404 `mobile_disabled`;
     - `/api/auth/refresh` with a Capacitor Origin → 403;
     - boot still parses in desktop 0.1.0;
     - the production web smoke passes.
2. **R2: desktop 0.2.0.** Signed builds; `publish-desktop.sh`; the 0.2.1 update rehearsal; then
   `DESKTOP_DOWNLOADS_ENABLED=true` in a web release; then the CMS desktop page via cms-sync.
3. **R3: Android internal track.**
   1. `cli push-credentials set` on the VPS (stdin).
   2. The well-known files with the real Team ID and fingerprints (a Caddy deploy with probes).
   3. `apps.mobile.tenantIds = [demo]` and `apps.push = true`.
   4. The internal testers: the owner and the demo staff.
   5. Device QA (below).
4. **R4: iOS TestFlight.** Internal testers, then external with beta review. The same QA on iPhone and iPad.
5. **R5: staged store releases.**
   - Play: closed testing if required, then production 10% → 50% → 100%.
   - App Store review, then release.
   - The portal push for guardians starts only after the lawyer clears the notice and DPIA text.
   - The CMS «تطبيق المحمول» page and the `/app` badges.
6. **R6: widen.** `apps.mobile` to more centers, then to `allCenters`. The directory only if approved.

**Gates**

1. **Static and unit.**
   - Typecheck every workspace; the Arabic lint (web scopes, the `app` scope, native strings); the RTL grep.
   - The full vitest with 0 failed, including `packages/client` and `apps/mobile/test`.
   - The route-inventory snapshot reviewed.
   - `mobile-bundle-secrets` clean; `cargo test` + clippy.
2. **API integration and e2e.** `apps/api/test/mobile/**` and `test/push/**`:
   - the lifetimes table;
   - the revocation matrix;
   - device mismatch and the absolute cap;
   - the 120 s grace with single-live;
   - kiosk pairing;
   - CORS and error headers;
   - the limits table;
   - the portal link → app;
   - the erase;
   - the push pipeline on fake-fcm;
   - payload privacy;
   - the quiet hours;
   - everything off → byte-identical boot and 404s.

   The front-door `e2e/mobile-api.spec.ts` runs through Caddy. The existing core, portal-qa and whatsapp-qa suites stay
   unchanged.
3. **App.**
   - Unit specs, as in M1.
   - Browser e2e: `e2e/mobile/*.spec.ts`, with Playwright serving the app's web build at `:4377`, Chromium and WebKit,
     390 × 844 and a tablet size, plugins on their web fallbacks.
   - Both sign-ins, slots and switching, staff screens, portal screens, kiosk pairing and scanning (an injected scan),
     offline banner, update gate, error states.
   - axe: 0 serious.
4. **Device QA checklists** (`docs/MOBILE.md` §QA). The devices:
   - a low-end Android (the minSdk floor);
   - Android 13 or 14 mid-range;
   - Android 15 or 16;
   - an iPhone on iOS 17 or 18 and one on the newest iOS;
   - an iPad for the kiosk.

   The checks, each in AR and EN, light and dark:
   - install and first run; add a center by typing, QR and link (App Link verified: `adb shell pm get-app-links`);
   - staff sign-in, the biometric lock, the slot switch;
   - camera scan check-in (QR and Code128 cards printed by `/m/student` cards);
   - POS collect with a timeout retry (no double payment), receipt share to WhatsApp;
   - chat media;
   - push in the foreground, background and killed states, the tap route, the lock-screen text (no data), the
     Android channels;
   - revoke from the web → signed out within one request;
   - the soft and force updates;
   - offline;
   - TalkBack and VoiceOver in Arabic, large font;
   - the kiosk: pairing, a full day on the charger, the exit PIN, Guided Access / pinning;
   - a backup and restore with no session carried over.
5. **Desktop QA.**
   - Windows 10 and 11, macOS 13 and 14+ (Intel + Apple silicon), Ubuntu 22.04 and 24.04 (deb + AppImage).
   - The checks: picker → demo opens `/admin`; the console host; a recent entry migrated from 0.1.0; SmartScreen and
     Gatekeeper clean; the update 0.2.0 → 0.2.1; receipts window; Excel export; payment mode with the Fawry staging
     3DS; SSE live after 30 minutes in the background on macOS 14.
6. **Security.**
   - An independent adversarial review of §7.
   - Targets: CORS, bypassing mobile endpoints from a browser origin, refresh replay across devices, link and QR
     injection, push payloads, limit rotation, the kiosk pairing, revocation races (sign-out vs refresh, as in Phase 4 Q7).
7. **After each production step:** probes, the browser and app checks with 0 console errors, and the vendor tools
   (Play pre-launch report, TestFlight crash list).

## 10. Owner items

| Item | Detail | Cost (indicative; confirm current prices) |
|---|---|---|
| **Google Play Console** | Register as an **organization** (needs a D-U-N-S number for the company), so the seller name is the company and the 12-tester / 14-day closed test is not required; a public contact email for the listing (the stores require one even though the site shows none) | US$25 once |
| **Apple Developer Program** | **Organization** enrollment (D-U-N-S); covers iOS, TestFlight, Developer ID for the Mac app and notarization; create the App Store Connect API key (App Manager) | US$99 a year |
| **Firebase** | Recommend a **new project «ecms-pro»**, not the tadreb.live one: separate service accounts, so a leaked key cannot message moodleapp users; separate quotas; analytics off. Add the Android and iOS apps, upload the APNs key, create a service account with only *Firebase Cloud Messaging API Admin*, and hand its JSON over for `cli push-credentials` | free |
| **The app name and icon** | «ECMS Pro» on both stores (check that the name is free); approve the icon (from the brand mark), the adaptive icon and the splash; confirm the app ID `live.tadreb.ecms.app` (permanent) | — |
| **Windows signing** | Check Azure Trusted Signing eligibility for the company; otherwise buy an OV certificate with cloud signing (SSL.com eSigner or Certum) | Trusted Signing ≈ US$10/month; OV + cloud signing ≈ US$150–400/year |
| **Desktop updater key custody** | Keep the two offline copies of the updater private key and its password | — |
| **GitHub Actions** | macOS minutes for the iOS and desktop builds (10× rate) may exceed the free quota; approve a spending limit | ≈ US$0.06–0.08 per macOS minute |
| **Privacy and legal** | The lawyer reviews: the app section of the privacy policy, the DPIA changes (FCM and APNs as sub-processors), whether the portal notice needs a new version, the directory (if wanted), the student audience (13+), and the self-erase wording | — |
| **App Review access** | Approve a fictitious review center with a fixed review code for one test number (§6.6) | — |
| **Store texts and screenshots** | Approve the AR/EN listings and the screenshot sets from the showcase pipeline | — |
| **Availability** | For R3 (push credentials, the first device install) and for the Play / App Store submissions | — |

## 11. Open questions

1. **App ID:** `live.tadreb.ecms.app` (recommended), or reuse `live.tadreb.ecms`? It is permanent once uploaded.
2. **Firebase:** a new project (recommended) or the tadreb.live one?
3. **The phone directory:** wanted at all? It is a cross-center index of hashed phones, OFF by default, and needs the
   lawyer.
4. **Students in the app:** may students sign in on the app at launch, and what is the store target audience? 13+ is
   recommended; under-13s mean the Families policy.
5. **Session caps:** 180 days absolute for phones and 365 for kiosks, or other numbers?
6. **The biometric lock:** suggested after sign-in (recommended), or forced for owners and accountants?
7. **Staff push:** which kinds are on by default (§2.9 list)? Should `payment.collected` push for owners? Quiet hours
   for staff too?
8. **The kiosk exit:** the local PIN (recommended), or a staff sign-in?
9. **Later scope:** thermal or Bluetooth receipt printing from phones, and an offline attendance queue. Both are left
   out of v1; are they wanted in Phase 8b?
10. **Custom-domain centers:** the app always uses the `*.ecms.tadreb.live` subdomain, and login links move there. Is
    that acceptable?
11. **macOS minimum:** 13.0 (recommended), or keep 12 for older Macs?
12. **Linux `.deb`:** auto-update only if the plugin supports it, otherwise a manual download. Acceptable?
13. **The web portal:** should it also show the new portal notifications list (cheap, the same endpoint)?
14. **Version support:** how many app versions stay supported before `min` is raised (proposed: the last 2 minor
    versions or 90 days)?
15. **A center-level switch:** may a center turn the app off for its own staff or guardians (`center_settings`), or is
    the platform pilot list enough?
