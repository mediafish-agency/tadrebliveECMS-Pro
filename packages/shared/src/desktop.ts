/**
 * «ECMS Pro للكمبيوتر» (release D1; apps/desktop/README.md, docs/CONTRACTS.md «Desktop D1»). A PC's approval: the owner or an
 * admin (`pc:manage`, never a teacher-limited user) makes a one-time code for a named PC in the center settings' «أجهزة
 * الكمبيوتر»; the app's own first-run page sends it (Rust, not a center page) and keeps the device token in Windows
 * Credential Manager. **In D1 approval gates nothing online:** a browser, and an unapproved copy of the app, use the center
 * as before. It is the identity the later offline releases will require. Keep every text honest about that.
 */
import { z } from 'zod';
import type { L } from './i18n.js';
import { SEMVER_RE, compareSemver, isSemver } from './mobile.js';

/** `reception` works the front desk (offline later: money too); `attendance` takes attendance only (later: no money data on it). */
export const PC_PROFILES = ['reception', 'attendance'] as const;
export type PcProfile = (typeof PC_PROFILES)[number];

export const PC_LIMITS = {
  /** a code lives this long; a new code for the same name does not replace it (there may be several PCs to set up) */
  codeTtlMin: 30,
  nameMax: 60,
  /** redeem: per address (a guess costs one of these; 40 bits against 10 a minute for 30 minutes) */
  redeemPerMin: 10,
  heartbeatPerMin: 30,
  /** open codes one center may hold */
  openCodesMax: 20,
  /** how often the app reports in, in hours */
  heartbeatEveryHours: 6,
} as const;

/** 8 Crockford characters (40 random bits; no I, L, O, U), read and typed by a person. */
export const PC_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PC_CODE_RE = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
/** What a person typed → the canonical code (upper case; spaces and hyphens dropped; Arabic digits read; I L → 1, O → 0), or null. */
export function normalizePcCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 30) return null;
  const c = input
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .toUpperCase()
    .replace(/[\s‎‏-]+/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  return PC_CODE_RE.test(c) ? c : null;
}
/** `XXXX-XXXX` for display. */
export const formatPcCode = (code: string): string => (code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

/** The device token: `pcd_` + 43 base64url characters (256 random bits); only its sha256 is stored. */
export const PC_TOKEN_RE = /^pcd_[A-Za-z0-9_-]{43}$/;

const pcName = z.string().trim().min(1).max(PC_LIMITS.nameMax);
const pcProfile = z.enum(PC_PROFILES);

export const PcApprovalCreateSchema = z.object({ name: pcName, profile: pcProfile }).strict();
export type PcApprovalCreateRequest = z.infer<typeof PcApprovalCreateSchema>;

export const PcUpdateSchema = z
  .object({ name: pcName.optional(), profile: pcProfile.optional() })
  .strict()
  .refine((v) => v.name !== undefined || v.profile !== undefined, { message: 'nothing_to_change' });
export type PcUpdateRequest = z.infer<typeof PcUpdateSchema>;

export const PcRedeemSchema = z
  .object({
    code: z.string().max(30).transform((v, c) => {
      const code = normalizePcCode(v);
      if (!code) {
        c.addIssue({ code: 'custom', message: 'pc_code_invalid' });
        return z.NEVER;
      }
      return code;
    }),
    appVersion: z.string().regex(SEMVER_RE),
  })
  .strict();
export type PcRedeemRequest = z.input<typeof PcRedeemSchema>;

export const PcHeartbeatSchema = z.object({ appVersion: z.string().regex(SEMVER_RE) }).strict();
export type PcHeartbeatRequest = z.infer<typeof PcHeartbeatSchema>;

export interface PcDeviceDto {
  id: number;
  /** never reused, even after a revoke: the later per-PC receipt series is built on it */
  deviceNo: number;
  name: string;
  profile: PcProfile;
  appVersion: string | null;
  /** the app's last report; null until it first reports */
  lastSeenAt: string | null;
  createdAt: string;
  revokedAt: string | null;
}
export interface PcApprovalDto {
  id: number;
  name: string;
  profile: PcProfile;
  expiresAt: string;
}
export interface PcListResponse {
  devices: PcDeviceDto[];
  /** codes made and not yet used (the code itself is shown once, at creation) */
  approvals: PcApprovalDto[];
}
export interface PcApprovalCreateResponse extends PcApprovalDto {
  /** the bare code; only ever in this answer */
  code: string;
}
/** POST redeem: everything the app keeps. `token` is only ever in this answer. */
export interface PcRedeemResponse {
  deviceNo: number;
  name: string;
  profile: PcProfile;
  token: string;
}
/** POST heartbeat. */
export interface PcHeartbeatResponse {
  deviceNo: number;
  name: string;
  profile: PcProfile;
}

/** The codes `tableError(PC_ERRORS, code)` answers. */
export const PC_ERRORS = {
  /** unknown, used, cancelled or expired: one answer for all, so a guess learns nothing */
  pc_code_invalid: { status: 422, message: { ar: 'كود الموافقة غير صحيح أو انتهت صلاحيته. اطلب كودًا جديدًا من مالك المركز.', en: 'That approval code is wrong or has expired. Ask the center owner for a new one.' } as L },
  /** no such token, or the owner revoked this PC */
  pc_revoked: { status: 401, message: { ar: 'أُلغيت الموافقة على هذا الجهاز.', en: 'This PC is no longer approved.' } as L },
  pc_not_found: { status: 404, message: { ar: 'هذا الجهاز غير موجود.', en: 'This PC was not found.' } as L },
  pc_codes_full: { status: 409, message: { ar: 'توجد أكواد موافقة كثيرة لم تُستخدم بعد. ألغِ ما لا تحتاج إليه أولًا.', en: 'There are too many unused approval codes. Cancel the ones you do not need first.' } as L },
} as const;
export type PcErrorCode = keyof typeof PC_ERRORS;

/** Routes. `pcs*` are the center settings' (a staff token, `pc:manage`); `redeem` and `heartbeat` are the app's, in Rust, on a center host. */
export const DESKTOP_PATHS = {
  /** GET (PcListResponse) */
  pcs: '/api/pcs',
  /** POST PcApprovalCreateRequest (PcApprovalCreateResponse) */
  pcApprovals: '/api/pcs/approvals',
  /** DELETE (204) */
  pcApproval: (id: number) => `/api/pcs/approvals/${id}`,
  /** PATCH PcUpdateRequest (PcDeviceDto) */
  pc: (id: number) => `/api/pcs/${id}`,
  /** POST (PcDeviceDto; a second call changes nothing) */
  pcRevoke: (id: number) => `/api/pcs/${id}/revoke`,
  /** POST PcRedeemRequest (PcRedeemResponse; 422 pc_code_invalid) — public, 10 / min per address */
  redeem: '/api/desktop/pc/redeem',
  /** POST PcHeartbeatRequest with `Authorization: Bearer <token>` (PcHeartbeatResponse; 401 pc_revoked) — public, 30 / min per address */
  heartbeat: '/api/desktop/pc/heartbeat',
  /** GET ?version=x.y.z (DesktopVersionDto) — every host; any failure answers `ok` */
  version: '/api/public/desktop/version',
} as const;

/* ------------------------------------------------------------------ the minimum version and the download switch */

/** Platform setting `desktop_release` (platform-settings.ts; console «تطبيق ECMS Pro»). */
export interface DesktopReleaseSetting {
  /** below this the app says it must update (it still fetches the update); null = no minimum */
  min: string | null;
  /** «تطبيق الكمبيوتر» links on the web app and the login page; the page at /download itself always answers */
  downloads: boolean;
}
export const DESKTOP_VERSION_STATUSES = ['ok', 'force'] as const;
export type DesktopVersionStatus = (typeof DESKTOP_VERSION_STATUSES)[number];
export interface DesktopVersionDto {
  status: DesktopVersionStatus;
  min: string | null;
}
/** `force` below a valid minimum. Anything missing or malformed is `ok`: an outage or a typo must never lock a center out. */
export function desktopVersionStatus(min: unknown, version: unknown): DesktopVersionStatus {
  return isSemver(min) && isSemver(version) && compareSemver(version, min) < 0 ? 'force' : 'ok';
}
