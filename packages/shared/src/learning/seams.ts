/**
 * Two SEAMS of «التعلّم» P3 that Phase 9b builds as CONTRACTS ONLY (p9b-0; docs/CONTRACTS.md «Phase 9b — step 0»;
 * docs/PHASE9-LMS-PLAN.md §6.6, §6.9): nothing reads them yet, and they change no answer, table or bundle.
 *
 * 1. L-M — app-only playback («في التطبيق فقط») in Phase 8's mobile app. It WAITS for Phase 8's app (M1, M3) to be
 *    merged: `portal_devices` (Phase 8, tenant 0018), the `m:p:<tenantId>` token audience, the capture-guard plugin.
 *    The contract it will build on:
 *    - SERVER RULE (§6.6): `/play` of a lesson with protection `app_only` starts only when the token's audience is
 *      `m:p:<tenantId>`, its `portal_devices` row is live with `platform ∈ {android, ios}`, and `app_version ≥
 *      LEARN_APP_MIN_VERSION` (api env, semver; unset = app-only is refused everywhere) — `appOnlyAllowed()` below is
 *      that rule as a pure function; otherwise 409 `learn_app_only`. Desktop (`app_desktop`) is refused until the
 *      joint desktop-proof spike; macOS / Linux never.
 *    - KEY WRAPPING (§6.6 hardening 1): at device registration the app sends a P-256 public key made in the Android
 *      Keystore (StrongBox when present) / the iOS Secure Enclave (`LrnAppDeviceKey`); the key answer of an app session
 *      is then `LrnWrappedKey` (ECDH-ES with an ephemeral P-256 key, HKDF-SHA256 → AES-128-GCM over the 16 key bytes,
 *      `application/vnd.ecms.lrn-key+json`), unwrapped only by the native side (`CaptureGuard.unwrapKey(blob)`, an
 *      addition the Phase 8 owner reviews). The public key lives on Phase 8's device row: a LATER tenant migration
 *      (after Phase 8's 0018 is merged) adds `portal_devices.lrn_key_spki text` + `lrn_key_attested_at timestamptz`
 *      — expand-only, never in Phase 9b's 0019.
 *    - ATTESTATION (§6.6 hardening 2): Play Integrity (Android) / App Attest (iOS) at registration; the verdicts are
 *      checked server-side by L-M, never trusted from the app.
 *    - THE APP SCREEN: CaptureGuard.setSecure(true) while the player is open (Android), getState / captureChanged →
 *      pause + cover «أوقف تسجيل الشاشة لمتابعة المشاهدة» (iOS), `screenshotTaken` → a `screenshot` event.
 * 2. L-DRM — the hardware DRM upgrade path. It WAITS for signed agreements (Google Widevine, Microsoft PlayReady,
 *    Apple FairPlay — the owner's workstream). The seam:
 *    - the platform job kind `repackage_drm` exists since platform 0015 (learning_jobs_kind_chk); the API NEVER creates
 *      one while LEARN_DRM_SYSTEMS is empty, and a worker that claims none (it asks `kinds: ['transcode']`) never sees one;
 *    - LEARN_DRM_SYSTEMS (api env, comma list of LRN_DRM_SYSTEMS; empty / unset = OFF, the only production value until
 *      the agreements): when set, PlayStart MAY carry `drm` (playback.ts LrnPlayDrm) for a media that has a DRM set;
 *    - packaging (Shaka Packager, raw keys, CMAF `cbcs`) under a new prefix, keys per LrnDrmLabel sealed like the
 *      AES keys (a later migration adds `lrn_media_keys.drm_label` or a sibling table — not in 0019);
 *    - the player: Shaka Player (pinned at step 0: shaka-player 5.2.12, installed, NOT imported anywhere) behind the
 *      same component, chosen by `navigator.requestMediaKeySystemAccess`; devices without DRM fall back to AES-128 SD;
 *    - the watermark, one playback at a time, devices and budgets stay (DRM does nothing against filming).
 */

/* ------------------------------------------------------------------ L-M (app-only) */

/** `portal_devices.platform` values that may play app-only lessons (Phase 8). */
export const LRN_APP_ONLY_PLATFORMS = ['android', 'ios'] as const;

/** What the app sends at device registration for key wrapping (L-M; Phase 8's device registration carries it). */
export interface LrnAppDeviceKey {
  /** the P-256 public key, SPKI DER, base64url */
  spki: string;
  /** Play Integrity token (Android) or App Attest key id + attestation (iOS) */
  attestation: { platform: 'android'; integrityToken: string } | { platform: 'ios'; keyId: string; attestationObject: string };
}

/** An app session's key answer (L-M), instead of the 16 raw bytes. */
export interface LrnWrappedKey {
  alg: 'ECDH-ES';
  enc: 'A128GCM';
  /** the ephemeral P-256 public key, uncompressed point (65 bytes), base64url */
  epk: string;
  /** 12 bytes, base64url */
  iv: string;
  /** AES-128-GCM of the 16 key bytes + the 16-byte tag, base64url */
  ct: string;
}

/** `major.minor.patch` ≥ (null = never: an unset LEARN_APP_MIN_VERSION refuses app-only everywhere). */
export function semverAtLeast(version: string | null | undefined, min: string | null | undefined): boolean {
  const re = /^(\d{1,4})\.(\d{1,4})\.(\d{1,6})$/;
  const a = version ? re.exec(version) : null;
  const b = min ? re.exec(min) : null;
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i++) {
    const x = Number(a[i]);
    const y = Number(b[i]);
    if (x !== y) return x > y;
  }
  return true;
}

/**
 * The app-only rule of §6.6 as a pure function (L-M's play guard calls it; the specs pin it): a Phase 8 mobile portal
 * token of this center, a live device row on Android or iOS, the app at least LEARN_APP_MIN_VERSION.
 */
export function appOnlyAllowed(s: {
  tenantId: number;
  audience: string;
  device: { live: boolean; platform: string; appVersion: string | null } | null;
  minVersion: string | null | undefined;
}): boolean {
  return s.audience === `m:p:${s.tenantId}` && !!s.device && s.device.live
    && (LRN_APP_ONLY_PLATFORMS as readonly string[]).includes(s.device.platform) && semverAtLeast(s.device.appVersion, s.minVersion);
}

/* ------------------------------------------------------------------ L-DRM (inert) */

export const LRN_DRM_SYSTEMS = ['widevine', 'playready', 'fairplay'] as const;
export type LrnDrmSystem = (typeof LRN_DRM_SYSTEMS)[number];
/** Keys per label (§6.9): SD (≤ 480p, any security level), HD (≥ 720p, hardware only: Widevine L1, PlayReady SL3000, FairPlay), audio. */
export const LRN_DRM_LABELS = ['SD', 'HD', 'AUDIO'] as const;
export type LrnDrmLabel = (typeof LRN_DRM_LABELS)[number];

/** LEARN_DRM_SYSTEMS as the API reads it: unknown names dropped, empty = OFF. */
export function parseDrmSystems(raw: string | null | undefined): LrnDrmSystem[] {
  return [...new Set((raw ?? '').split(',').map((s) => s.trim().toLowerCase()).filter((s): s is LrnDrmSystem => (LRN_DRM_SYSTEMS as readonly string[]).includes(s)))];
}
