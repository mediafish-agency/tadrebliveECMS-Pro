# «ECMS Pro» mobile app — builds, releases and device QA

The app for center staff (and the self check-in tablet), guardians and students: `apps/mobile` (`@ecms/mobile`), Angular
22 zoneless + Ionic 9 + Capacitor 8 on `@ecms/client`. Design: docs/PHASE8-APPS-PLAN.md §4 (the app), §6 (build and
release), §7 (security), §9 (gates); contracts: docs/CONTRACTS.md «Phase 8 — step 0» and «S0». This file is the
operator's side: how to build, sign, ship and check it. **The app ships OFF**: it exists for a center only while the
platform setting `apps.mobile` lists it (the console's «التطبيقات»); every app route of an unlisted center answers 404
`mobile_disabled`.

| | |
|---|---|
| App id (Android package, iOS bundle id) | `live.tadreb.ecms.app` — permanent once uploaded (owner item 1) |
| Name | «ECMS Pro» on both stores |
| Android | minSdk 24, compile / target 36 (S0), AGP 8.13, Gradle 8.14, JDK 21 |
| iOS | 15.0+, **CocoaPods** (ML Kit's barcode scanner has no Swift package: S0 finding 4 / Deviation 16), the newest stable Xcode in CI |
| Version | `apps/mobile/package.json` `version` → `scripts/mobile/version.mjs` writes `versionName`, `MARKETING_VERSION` and the app's `APP_VERSION` (`--check` in CI) |
| Build numbers | Android `versionCode` = `MOBILE_BUILD_NUMBER` (CI: run number + 10000; local: 1); iOS `CFBundleVersion` = the CI run number |
| Web build | `npm run build:mobile` (`@ecms/shared` + `apps/mobile/build/prepare.mjs`: the CSP from `ECMS_MEDIA_ORIGIN` / `ECMS_LEARN_CDN_ORIGIN`, the web's i18n) → `apps/mobile/dist/mobile/browser` |
| Native copy | `npx cap sync <android\|ios>` from `apps/mobile` (plugins resolved in the hoisted `node_modules`: `../../../node_modules`) |

## Android

### On this machine — `scripts/mobile/android.sh`
```bash
bash scripts/mobile/android.sh                 # debug APK → apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
bash scripts/mobile/android.sh debug --install # … and adb install -r on the one device or emulator attached
bash scripts/mobile/android.sh release         # signed AAB → apps/mobile/android/app/build/outputs/bundle/release/app-release.aab
bash scripts/mobile/android.sh release --skip-web   # reuse the last web build
```
- **JDK 21:** `JAVA_HOME` if it is a 21, else `/usr/lib/jvm/java-21-openjdk-amd64` (this machine; the PATH's `java` is
  17 and `JAVA_HOME` 11 — S0 finding 8), else Temurin 21 is downloaded once into `~/.ecms-jdk/` (its SHA-256 checked).
  The script prints the JDK it uses.
- **SDK:** `ANDROID_HOME`, else `ANDROID_SDK_ROOT`, else `~/Android/Sdk`; `platforms;android-36` and
  `build-tools;36.0.0` are installed with `sdkmanager` when missing.
- **Release signing** reads `~/.ecms-secrets/android/upload.jks` and `~/.ecms-secrets/android/keystore.properties`
  (`storePassword=`, `keyAlias=`, `keyPassword=`; optional `storeFile=`), **never the repository**
  (`scripts/test/mobile-bundle-secrets.spec.ts` fails on a keystore, a `keystore.properties`, a
  `google-services.json` or a `GoogleService-Info.plist` in git). The key goes to Gradle as AGP's injected signing
  properties through the environment (no `signingConfig` in `build.gradle`, nothing on a command line), and the script
  verifies the bundle's signature with `jarsigner`.
- **Push on a local build** needs `apps/mobile/android/app/google-services.json` (git-ignored; the owner's Firebase
  project). Without it the google-services plugin is skipped and the app runs without push.
- **Emulators:** two API 37 AVDs exist (Medium_Phone, Pixel_10_Pro_XL; 16 KB pages, x86_64; KVM usable). Run them with
  `-read-only -no-snapshot` when another agent may use them.

**Checked on 2026-10-22** (p8-mobile bccea6a5 + these files, a clean checkout, the workflow's manual-run steps on this
machine): `npm ci --ignore-scripts` → `version.mjs --check` → `build:mobile` → `cap sync android` (22 plugins) → the
bundle-secrets spec (6 / 6, on the real bundle and its native copy) → `assembleDebug`: `app-debug.apk` 32.6 MB,
`live.tadreb.ecms.app`, versionCode 10001, versionName 1.0.0, min SDK 24, target 36 → `bundleRelease` (unsigned). And
`android.sh release` with a throw-away upload key: a signed `app-release.aab` (`jarsigner -verify`).

### CI — `.github/workflows/mobile-android.yml`
- **Manual run:** a debug APK and an **unsigned** release bundle as run artifacts; no secret is read.
- **Tag `mobile-v<x.y.z>`** (= `apps/mobile/package.json`): the `release` environment (required reviewers), the AAB
  signed with the upload key, then **Play's internal track** (`r0adkll/upload-google-play`, the service account).
- Steps: `npm ci --ignore-scripts`, `version.mjs --check`, Temurin 21, the SDK, `build:mobile`, `cap sync android`,
  **the bundle-secrets spec on what is about to be packaged**, `google-services.json` from its secret, Gradle.

## iOS

### CI only — `.github/workflows/mobile-ios.yml` + `apps/mobile/ios/fastlane/`
No Xcode on this machine: every iOS build runs on a GitHub `macos-15` runner (10× minutes: owner item 6).
- **Manual run, lane `simulator`** (default): an unsigned simulator build (`CODE_SIGNING_ALLOWED=NO`): the project, the
  22 pods (incl. `EcmsCapacitorCaptureGuard`) and the web bundle compile. No secret.
- **Manual run, lane `build`:** the signed App Store IPA, **not uploaded** — the TestFlight dry run (the `release`
  environment's approval).
- **Tag `mobile-v<x.y.z>`:** lane `beta` = build + `upload_to_testflight` (internal testers; external testers after
  Apple's beta review, by hand).
- Signing is **automatic with the App Store Connect API key** (`-allowProvisioningUpdates` + the key): Xcode uses a
  cloud-managed distribution certificate and the App Store profile — no `.p12` in CI.
- fastlane and CocoaPods are pinned in `apps/mobile/ios/fastlane/Gemfile` + `Gemfile.lock` (every locked gem published on
  or before 2026-10-07); CI runs them with `BUNDLE_GEMFILE` pointing there.
- Locally (a Mac): `cd apps/mobile/ios && BUNDLE_GEMFILE=$PWD/fastlane/Gemfile bundle exec fastlane ios simulator`.

## Signing assets and secrets (plan §6.4)

| Asset | Where | Who |
|---|---|---|
| App id `live.tadreb.ecms.app` | Apple Identifiers (Push, Associated Domains); the Play app | owner |
| Android **upload key** | `upload.jks`: two offline copies + the `release` secrets `ANDROID_UPLOAD_KEYSTORE_B64`, `ANDROID_UPLOAD_KEYSTORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD`; locally `~/.ecms-secrets/android/` | owner, lead |
| Android **app signing key** | Play App Signing (Google holds it); its SHA-256 goes into `assetlinks.json` (R3, P8-A4's template) | Play Console |
| Play upload | `PLAY_SERVICE_ACCOUNT_JSON`: a service account with release rights on the internal track only | owner |
| iOS distribution | cloud-managed through the API key; `ASC_KEY_ID`, `ASC_ISSUER_ID`, `ASC_KEY_P8_B64` (an App Manager key), `APPLE_TEAM_ID` (also the AASA file's team) | owner |
| APNs auth key (.p8) | uploaded to **Firebase** (Cloud Messaging → APNs), never to GitHub | owner |
| Firebase configs | `GOOGLE_SERVICES_JSON_B64`, `GOOGLE_SERVICE_INFO_PLIST_B64` (public identifiers, still out of git; the API key restricted to the package and the bundle) | owner |
| FCM server credential | sealed on the VPS only (`cli push-credentials set` over stdin, P8-A3) | owner, lead |
| CSP origins | variables `ECMS_MEDIA_ORIGIN`, `ECMS_LEARN_CDN_ORIGIN` (not secrets) | lead |

All secrets live in the GitHub **`release` environment** with required reviewers; manual runs never read them (the
iOS `build` lane asks for the environment's approval).

## Icons, splash and native strings
- Icons and splash come from `apps/mobile/resources/` (the owner-approved artwork from
  `apps/web/public/brand/mark-1024.png`, with an Android adaptive icon): `cd apps/mobile && npx @capacitor/assets@3.0.5
  generate` (not a dependency: it pulls `sharp`). Commit the generated `res/` and `Assets.xcassets` files.
- The push loc-keys' texts (`push_s_<kind>_t|b`, `push_p_<kind>_t|b`) are generated by `scripts/mobile/native-strings.mjs`
  from `apps/mobile/native-strings/{ar,en}.json` (P8-M1).

## Store listings and screenshots
- The texts: `docs/design/copy/app-store/{ar,en}.md`; their evidence, the Data safety / App Privacy answers, the rating,
  the review notes: `claims.md` there. Owner's approval before the first submission (item 10).
- The screenshots: «Screenshots» below.

## Screenshots
The store sets come from the Phase 7 showcase stack (docs/SHOWCASE.md) and the app's own web build:
```bash
scripts/showcase/stack.sh up --fresh && npx tsx scripts/showcase/seed.ts          # «مركز النور التعليمي»
npm run build:shared && npm run build:e2e -w @ecms/mobile                          # the app over the local stack
npx playwright test -c e2e/showcase/showcase.config.ts --project='app-*'            # 4 devices × AR / EN
```
- Output: `.tmp/showcase/app-shots/<device>/<key>.<ar|en>.png` and `index.json` (each shot's alt text and store
  caption, the requests the stack could not answer, and the shots still waiting for their screens). The app is served
  from `apps/mobile/dist/mobile-e2e/browser` (`APP_DIST` to change it) on port 4492; requests to any port but that one
  and the door's are refused, so a build pointing elsewhere never reaches another worktree's server.
- 2026-10-22, on p8-mobile bccea6a5: the M1 set — «إضافة مركز» on the four devices and «alnour» typed on the two phones,
  AR and EN (12 PNGs at the stores' sizes); the five caption shots wait for A1 / A2 and M2–M4. The app's e2e build
  still calls its fixed API port (3447): its documented `?api=<port>` override is not implemented yet (P8-M1).
- The shot list is `e2e/showcase/shots/app.ts`. A shot names what it `needs` (A1, A2, M2, M3, M4); until those are merged
  it is skipped and listed under `waiting` — never mocked. The first screens (M1: «إضافة مركز») need no sign-in.
- The signed-in shots need the stack's API to allow the app's origin and the center to be listed: the stack's `api.env`
  has `MOBILE_DEV_ORIGINS=http://localhost:4492` (scripts/showcase/stack.sh writes it, `SHOWCASE_APP_PORT` to change
  the port; ecms-site's copy leaves it out), and the console's «التطبيقات» must list `alnour` in `apps.mobile`.
- Devices (pixels): `app-iphone` 1320 × 2868, `app-ipad` 2064 × 2752, `app-android` 1080 × 2400, `app-android-tablet`
  1600 × 2560; `?ionic:mode=ios|md` per platform.

## Release stages (plan §6.7, §9)

| Step | What |
|---|---|
| R3 | Android internal track: `push-credentials set`, the well-known files with the real ids, `apps.mobile.tenantIds = [demo]`, `apps.push = true`, the owner and the demo staff as testers, device QA below |
| R4 | iOS TestFlight: internal, then external (beta review); the same QA on iPhone and iPad |
| R5 | Play: production 10% → 50% → 100% (halt on a crash or a regression); App Store review → manual release, phased release for updates; the portal push for guardians only after the lawyer's yes |
| R6 | widen `apps.mobile` to more centers, then `allCenters` — a separate, reversible step |

**Rollback:** the app is a client; the server switch is `apps.mobile` (remove the center: its app calls answer 404 at
once, its devices sign out on the next refresh). A bad build: halt the staged rollout (Play) / stop the phased release
(Apple), then raise `app_release.<platform>.min` (console «التطبيقات») to force the fixed version.

## Kiosk (self check-in tablet)
1. On the web, the center creates a user for the tablet (the kiosk role) and opens its pairing QR code (P8-W; 80-bit,
   single use, 10 minutes).
2. In the app on the tablet: «إضافة مركز» → scan the code; choose the front or back camera and the 6-digit exit PIN.
3. Lock the tablet to the app (the help center's article «تثبيت جهاز الحضور الذاتي»):
   - **Android — screen pinning:** Settings → Security → «تثبيت التطبيقات» (App pinning) on; open the app → Overview →
     the app's icon → «تثبيت»; unpinning asks for the device PIN.
   - **iPad — Guided Access:** Settings → Accessibility → Guided Access on, with a passcode; open the app, triple-click
     the top (or Home) button → «بدء»; triple-click and the passcode to end it.
4. Leaving the check-in mode: a 3-second press on the logo, then the exit PIN (5 failures lock it for 15 minutes). A lost
   PIN: revoke the device from the web, which signs the tablet out.

## Device QA (plan §9 gate 4) {#qa}
Devices: a low-end Android at minSdk 24; an Android 13 or 14 mid-range; Android 15 or 16; an iPhone on iOS 17 or 18 and
one on the newest iOS; an iPad (the kiosk). **Every check in Arabic and English, light and dark.** Record the device,
OS, build and result per line.

- [ ] Install and first run; add a center by typing, by QR and by a link — App Links verified
      (`adb shell pm get-app-links live.tadreb.ecms.app`: `verified` for `*.ecms.tadreb.live`)
- [ ] Staff sign-in; the biometric lock (cold start, after 5 minutes in the background, 3 failures → sign-out offer);
      switching between two centers
- [ ] Camera check-in: QR and Code128 on cards printed from `/m/student` cards; the 1.5-second de-dupe; a wedge scanner
- [ ] Reception: collect with a forced timeout and a retry → **one payment** (the same `Idempotency-Key`); share the
      receipt to WhatsApp
- [ ] Chat media (send and open an image and a document)
- [ ] Push in the foreground, the background and after a kill; the tap opens the right screen; the lock screen shows no
      data (no name, phone or amount); the Android channels in the system settings
- [ ] Revoke the device from the web → signed out on its next request
- [ ] The soft update prompt and the forced update (raise `app_release.<platform>.soft` / `.min`)
- [ ] Offline: the banner, cached screens marked stale, no write lost silently
- [ ] TalkBack and VoiceOver in Arabic; the largest font size; RTL layouts
- [ ] Kiosk: pairing, a full day on the charger (keep-awake, no sleep), the exit PIN, Guided Access / screen pinning
- [ ] Backup and restore (or a device-to-device transfer): **no session** carried over (`allowBackup=false`, the
      Keychain's `afterFirstUnlockThisDeviceOnly`)
- [ ] Release build: WebView debugging off (`chrome://inspect` does not list it), no console errors beyond S0 finding 6's
      allow-list

## Security checks owned by the release (plan §7)
- `scripts/test/mobile-bundle-secrets.spec.ts`: no signing material or Firebase config file in git under `apps/mobile`,
  and no credential (private key, service account, sealed `v1.` secret, `Authorization:` literal, secret-named literal,
  Google API key, FCM server key, JWT, keystore password) in any tracked file, the web build or its native copies; no
  source map shipped. Both workflows run it before packaging.
- No analytics, ads or crash SDK; exact pinned versions; `npm ci --ignore-scripts` in CI.
- Certificates and keys: the lead's checklist at R2 / R3 — every secret in the `release` environment, the upload key and
  the desktop updater key with two offline copies, the ASC key with the App Manager role only.

## Troubleshooting
- **`cap sync` cannot find a plugin:** run it from `apps/mobile` after a root `npm ci`; the native projects reference
  the hoisted `node_modules` (`../../../node_modules`).
- **`./gradlew: Permission denied`** on a fresh checkout: the wrapper must be committed executable (`git update-index
  --chmod=+x apps/mobile/android/gradlew`); `android.sh` and the workflow call it as `bash ./gradlew` either way.
- **The google-services plugin is skipped:** expected without `google-services.json` (no push).
- **Console errors on a debug build** from Capacitor's bridge (Ionic's `Keyboard.getResizeMode` probe on Android, FCM
  without a Firebase config, the first safe-area injection): S0 finding 6; release builds do not log them.
- **iOS `pod install` fails on ML Kit:** the project must stay on CocoaPods (Deviation 16); never `--packagemanager SPM`.
