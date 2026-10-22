#!/usr/bin/env bash
# «ECMS Pro» Android builds on this machine (docs/PHASE8-APPS-PLAN.md §6.1, P8-R).
#
# Usage: bash scripts/mobile/android.sh [debug | release] [--skip-web] [--install]
#   debug      apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk (the default)
#   release    apps/mobile/android/app/build/outputs/bundle/release/app-release.aab, signed with the UPLOAD key from
#              ~/.ecms-secrets/android/ (never the repo): upload.jks + keystore.properties
#                storePassword=…  keyAlias=…  keyPassword=…   (storeFile= optional, default: upload.jks beside it)
#              Google re-signs it with the app signing key (Play App Signing). Refused without the two files.
#   --skip-web reuse the web build already in apps/mobile/dist (no `npm run build:mobile`)
#   --install  debug only: `adb install -r` the APK on the one device / emulator attached
# Env:
#   JAVA_HOME           a JDK 21 (default: /usr/lib/jvm/java-21-openjdk-amd64, this machine's — S0 finding 8; else
#                       Temurin 21 is downloaded once into ~/.ecms-jdk/ and its SHA-256 checked)
#   ANDROID_HOME        the SDK (default: $ANDROID_SDK_ROOT, else ~/Android/Sdk); platform 36 + build-tools 36.0.0 are
#                       installed with sdkmanager when missing (the Capacitor 8 targets, S0)
#   ECMS_MEDIA_ORIGIN, ECMS_LEARN_CDN_ORIGIN   the app's CSP origins (apps/mobile/build/prepare.mjs; unset = none)
#   MOBILE_BUILD_NUMBER the versionCode (default 1; the CI's is its run number + 10000)
#   ECMS_SECRETS_DIR    the signing folder (default ~/.ecms-secrets/android)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
APP=$ROOT/apps/mobile
export PATH=$HOME/.nvm/versions/node/v22.22.3/bin:$PATH

MODE=debug SKIP_WEB=0 INSTALL=0
for a in "$@"; do
  case "$a" in
    debug | release) MODE=$a ;;
    --skip-web) SKIP_WEB=1 ;;
    --install) INSTALL=1 ;;
    -h | --help) sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "unknown argument $a" >&2; exit 2 ;;
  esac
done
[[ -d $APP/android ]] || { echo "no Android project at $APP/android (P8-M1)" >&2; exit 1; }

# 1. JDK 21 ------------------------------------------------------------------------------------------------------------
jdk_major() { "$1/bin/java" -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -1; }
TEMURIN_DIR=$HOME/.ecms-jdk/temurin-21
pick_jdk() {
  local c
  for c in "${JAVA_HOME:-}" /usr/lib/jvm/java-21-openjdk-amd64 "$TEMURIN_DIR"; do
    [[ -n $c && -x $c/bin/java && $(jdk_major "$c") == 21 ]] && { echo "$c"; return 0; }
  done
  return 1
}
if ! JDK=$(pick_jdk); then
  echo "→ no JDK 21 found: installing Temurin 21 into $TEMURIN_DIR"
  arch=$(uname -m); [[ $arch == x86_64 ]] && arch=x64; [[ $arch == aarch64 ]] && arch=aarch64
  meta=$(curl -fsSL "https://api.adoptium.net/v3/assets/latest/21/hotspot?os=linux&architecture=$arch&image_type=jdk&vendor=eclipse")
  url=$(printf '%s' "$meta" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s)[0].binary.package;console.log(p.link+" "+p.checksum)})')
  tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
  curl -fsSL "${url% *}" -o "$tmp/jdk.tar.gz"
  echo "${url#* }  $tmp/jdk.tar.gz" | sha256sum -c --quiet
  mkdir -p "$TEMURIN_DIR" && tar -xzf "$tmp/jdk.tar.gz" -C "$TEMURIN_DIR" --strip-components=1
  JDK=$TEMURIN_DIR
fi
export JAVA_HOME=$JDK
export PATH=$JAVA_HOME/bin:$PATH
echo "→ JDK: $JAVA_HOME ($("$JAVA_HOME/bin/java" -version 2>&1 | head -1))"

# 2. Android SDK -------------------------------------------------------------------------------------------------------
export ANDROID_HOME=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}
export ANDROID_SDK_ROOT=$ANDROID_HOME
[[ -d $ANDROID_HOME ]] || { echo "no Android SDK at $ANDROID_HOME (set ANDROID_HOME)" >&2; exit 1; }
SDKMANAGER=$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager
if [[ ! -d $ANDROID_HOME/platforms/android-36 || ! -d $ANDROID_HOME/build-tools/36.0.0 ]]; then
  [[ -x $SDKMANAGER ]] || { echo "sdkmanager missing: $SDKMANAGER" >&2; exit 1; }
  echo "→ sdkmanager platforms;android-36 build-tools;36.0.0"
  yes | "$SDKMANAGER" --sdk_root="$ANDROID_HOME" "platforms;android-36" "build-tools;36.0.0" >/dev/null
fi
echo "→ Android SDK: $ANDROID_HOME"

# 3. Release signing (before any build: refuse early) -------------------------------------------------------------------
SECRETS=${ECMS_SECRETS_DIR:-$HOME/.ecms-secrets/android}
SIGNING=()
if [[ $MODE == release ]]; then
  props=$SECRETS/keystore.properties
  [[ -f $props ]] || { echo "release needs $props and the upload keystore (never in the repo; docs/MOBILE.md)" >&2; exit 1; }
  prop() { sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" "$props" | tail -1 | tr -d '\r'; }
  store=$(prop storeFile); store=${store:-upload.jks}; [[ $store == /* ]] || store=$SECRETS/$store
  [[ -f $store ]] || { echo "no upload keystore at $store" >&2; exit 1; }
  for k in storePassword keyAlias keyPassword; do [[ -n $(prop "$k") ]] || { echo "$props: $k is missing" >&2; exit 1; }; done
  # AGP's injected signing properties, as Gradle project properties from the environment (never on a command line
  # other users could read in `ps`); android/app/build.gradle needs no signingConfig for them
  SIGNING=(
    "ORG_GRADLE_PROJECT_android.injected.signing.store.file=$store"
    "ORG_GRADLE_PROJECT_android.injected.signing.store.password=$(prop storePassword)"
    "ORG_GRADLE_PROJECT_android.injected.signing.key.alias=$(prop keyAlias)"
    "ORG_GRADLE_PROJECT_android.injected.signing.key.password=$(prop keyPassword)"
  )
fi

# 4. The web build and cap sync ------------------------------------------------------------------------------------------
if ((!SKIP_WEB)); then
  echo "→ npm run build:mobile (CSP origins: media «${ECMS_MEDIA_ORIGIN:-}», learning «${ECMS_LEARN_CDN_ORIGIN:-}»)"
  (cd "$ROOT" && npm run build:mobile)
fi
[[ -f $APP/dist/mobile/browser/index.html ]] || { echo "no web build in $APP/dist/mobile/browser (drop --skip-web)" >&2; exit 1; }
echo "→ cap sync android"
(cd "$APP" && npx cap sync android)

# 5. Gradle ------------------------------------------------------------------------------------------------------------------
export MOBILE_BUILD_NUMBER=${MOBILE_BUILD_NUMBER:-1}
cd "$APP/android"
if [[ $MODE == debug ]]; then
  bash ./gradlew --no-daemon assembleDebug
  OUT=$APP/android/app/build/outputs/apk/debug/app-debug.apk
else
  env "${SIGNING[@]}" bash ./gradlew --no-daemon bundleRelease
  OUT=$APP/android/app/build/outputs/bundle/release/app-release.aab
  # the bundle must carry the upload key's signature (an AAB is a signed jar; jarsigner exits 0 for an unsigned one too,
  # so its verdict is read: «jar verified.»)
  "$JAVA_HOME/bin/jarsigner" -verify "$OUT" 2>&1 | grep -q '^jar verified\.' || { echo "! $OUT is not signed" >&2; exit 1; }
fi
[[ -f $OUT ]] || { echo "! no $OUT" >&2; exit 1; }
echo "✓ $MODE: $OUT ($(du -h "$OUT" | cut -f1); versionCode $MOBILE_BUILD_NUMBER)"

if ((INSTALL)); then
  [[ $MODE == debug ]] || { echo "--install is for debug builds (a release AAB goes to Play)" >&2; exit 2; }
  "$ANDROID_HOME/platform-tools/adb" install -r "$OUT"
fi
