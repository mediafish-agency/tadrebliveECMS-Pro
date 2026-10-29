/**
 * «الصورة الشخصية» and the staff's own name (docs/CONTRACTS.md «الصورة الشخصية»; tenant migration 0021): every center user
 * edits their own name and photo («إعداداتي»); an admin with `user:update` renames anyone (the engine) and uploads or removes
 * anyone's photo («الملف الشخصي» in the users list). The photo is their avatar across the center app and — for a user
 * linked to a teacher, once the teacher consented — in the student / guardian portal (`teacherAvatar`, never on /s/<token>).
 *
 * Storage: the public media store (Spaces + CDN, immutable), `t<id>/u/<aa>/<hex64>-{256,64}.webp` — a RANDOM 256-bit name
 * per upload (no two rows share a file; a URL cannot be derived from the picture). The browser crops a square and encodes
 * both sizes exactly; the API re-checks them (checkMediaImage: the real type from the bytes, metadata stripped). The row
 * keeps the 256 px path only (`users.avatar_path`); `avatarSrc()` derives the 64 px twin.
 */
import { mediaHref } from './cms.js';
import type { L } from './i18n.js';

/* ------------------------------------------------------------------ names */

/** «أ.», «د.», «م.», «أ.د.», «Mr.», «Dr.», «Eng.»…: a short word ending with a dot or a slash (also «د/»). */
const TITLE_ABBR = /^[\p{L}.]{1,5}[./]$/u;
/** Titles written out in full: never the person's initial. */
const TITLE_WORDS = new Set([
  'أستاذ', 'الأستاذ', 'أستاذة', 'الأستاذة', 'استاذ', 'الاستاذ', 'استاذة', 'الاستاذة', 'دكتور', 'الدكتور', 'دكتورة', 'الدكتورة',
  'مهندس', 'المهندس', 'مهندسة', 'المهندسة', 'مستر', 'مس', 'ميس', 'كابتن', 'الكابتن', 'الشيخ', 'شيخ',
  'mr', 'mrs', 'ms', 'miss', 'dr', 'eng', 'prof', 'mister', 'doctor', 'captain',
]);
const ARABIC = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/;
const firstLetter = (w: string): string | undefined => [...w].find((ch) => /\p{L}/u.test(ch));
const isTitle = (w: string): boolean => TITLE_ABBR.test(w) || TITLE_WORDS.has(w.toLowerCase().replace(/[./]+$/, ''));

/**
 * An avatar's letters: one for an Arabic name (two joined Arabic letters read as a word), the first letters of the first
 * two words for a Latin one (one for a single word); a title in front («أ.», «د.», «Mr.») is skipped. Unicode-aware (a word
 * without a letter — an emoji, a number — is skipped). null for an empty name: the avatar shows an icon.
 */
export function initialsOf(name: string | null | undefined): string | null {
  const words = (name ?? '').trim().split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const named = words.filter((w) => !isTitle(w));
  const list = named.length ? named : words;
  if (!list.length) return null;
  const first = firstLetter(list[0]!)!;
  if (ARABIC.test(first) || list.length === 1) return first.toLocaleUpperCase();
  return (first + (firstLetter(list[1]!) ?? '')).toLocaleUpperCase();
}

export const STAFF_NAME_LIMITS = { min: 2, max: 120 } as const;

/** Spaces a name may be typed with (tabs, new lines, no-break and wide spaces): one plain space each run. */
const NAME_SPACES = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]+/g;
/**
 * Never in a name: control characters, format characters (bidi marks, embeddings, overrides and isolates, zero-width
 * joiners / spaces, the BOM, soft hyphens), lone surrogates, private use, line / paragraph separators — anything that
 * could make one name look like another (or reorder the text around it).
 */
const NAME_FORBIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\u2028\u2029]/u;

/**
 * A staff user's name as stored (every write path: «إعداداتي», the engine, imports, POST /api/users): NFC, every run of
 * spaces one space, trimmed; null when it is shorter than 2 or longer than 120 characters, has no letter, or holds a
 * forbidden character (above).
 */
export function normalizeStaffName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.normalize('NFC').replace(NAME_SPACES, ' ').trim();
  if (name.length < STAFF_NAME_LIMITS.min || name.length > STAFF_NAME_LIMITS.max) return null;
  if (NAME_FORBIDDEN.test(name) || !/\p{L}/u.test(name)) return null;
  return name;
}

/* ------------------------------------------------------------------ the photo */

/** A staff user as shown beside their name (chat, announcements…): `avatar` = the 256 px path, null = initials. */
export interface UserRef {
  id: number;
  name: string;
  avatar: string | null;
}

export const AVATAR_LIMITS = {
  /** the two square sizes the browser makes and the API takes, exactly (multipart fields `v256`, `v64`) */
  px: [256, 64] as const,
  /** each file, after the browser's encoding (the quality steps down until it fits) */
  maxBytes: 100 * 1024,
  /** a picked file larger than this is not even decoded */
  inputMaxMb: 20,
} as const;
export type AvatarSize = (typeof AVATAR_LIMITS.px)[number];

/** The multipart field of one size (`v256`, `v64`). */
export const avatarField = (px: AvatarSize): string => `v${px}`;

/** A stored avatar path: `/files/t<id>/u/<aa>/<hex64>-256.webp` (users_avatar_path_chk). */
export const AVATAR_PATH_RE = /^\/files\/t[1-9][0-9]{0,9}\/u\/[0-9a-f]{2}\/[0-9a-f]{64}-256\.webp$/;

/**
 * The URL of a stored avatar at `px` (64 for the small sizes, 256 from `m` up), on the media CDN when `base` is set
 * (mediaHref); null without a photo or for a path that is not an avatar's.
 */
export function avatarSrc(path: string | null | undefined, px: AvatarSize, base: string | null | undefined): string | null {
  if (!path || !AVATAR_PATH_RE.test(path)) return null;
  return mediaHref(px === 256 ? path : path.replace(/-256\.webp$/, `-${px}.webp`), base);
}

/* ------------------------------------------------------------------ the profile */

/** The photo's portal consent: when, by whom (their name), and whether the user gave it themselves. */
export interface PortalPhotoConsent {
  at: string;
  byName: string | null;
  /** false = an admin attested it «بموافقة المدرس» */
  self: boolean;
}

/**
 * GET / PATCH API.me.profile (the signed-in user's own), and the answers of API.users.avatar(id) / avatarConsent(id) (an
 * admin's «الملف الشخصي»): the name and photo, and the portal consent where it applies.
 */
export interface MyProfile {
  id: number;
  name: string;
  login: string;
  /** the 256 px photo's path (avatarSrc), null = initials */
  avatar: string | null;
  /** linked to a teacher: the photo may show in the portal with consent */
  teacherLinked: boolean;
  /** the center's portal is on (the consent switch shows only then) */
  portalOn: boolean;
  /** null = no consent (the portal shows the teacher's initials) */
  portalPhoto: PortalPhotoConsent | null;
}

/** PATCH API.me.profile: open in read_only (only a new photo needs a paid subscription). */
export interface MyProfilePatch {
  /** normalizeStaffName's rules */
  name?: string;
  /** «اعرض صورتي للطلاب وأولياء الأمور في البوابة» (a teacher-linked user with a photo) */
  portalPhotoConsent?: boolean;
}

/** PUT API.users.avatarConsent(id): an admin attests the teacher's consent «بموافقة المدرس» (or withdraws it). */
export interface UserAvatarConsentRequest {
  consent: boolean;
}

export const PEOPLE_ERRORS = {
  /** a part missing or not an exact square WebP of its size (the bytes are checked, never the name or type sent) */
  avatar_invalid: { status: 422, message: { ar: 'الصورة غير صالحة. اختر صورة أخرى وحاول مرة أخرى.', en: 'This picture is not valid. Choose another one and try again.' } },
  /** a part over AVATAR_LIMITS.maxBytes (plain text: the web bundle does not carry the arithmetic) */
  avatar_too_large: { status: 413, message: { ar: 'حجم الصورة أكبر من 100 كيلوبايت. اختر صورة أخرى.', en: 'The picture is larger than 100 KB. Choose another one.' } },
  /** the consent needs a user linked to a teacher */
  avatar_consent_no_teacher: {
    status: 409,
    message: { ar: 'هذا الحساب غير مرتبط بمدرس، فلا تظهر صورته في البوابة.', en: 'This account is not linked to a teacher, so its photo never shows in the portal.' },
  },
  /** the consent needs a photo */
  avatar_consent_no_photo: { status: 409, message: { ar: 'أضف صورة شخصية أولًا.', en: 'Add a photo first.' } },
  /** normalizeStaffName refused the name */
  name_invalid: {
    status: 422,
    message: { ar: 'اكتب اسمًا من 2 إلى 120 حرفًا، بدون رموز خفية.', en: 'Enter a name of 2 to 120 characters, without hidden characters.' },
  },
} as const satisfies Record<string, { status: number; message: L }>;
export type PeopleErrorCode = keyof typeof PEOPLE_ERRORS;

/* ------------------------------------------------------------------ test ids */

export const PEOPLE_TID = {
  /** ecms-user-avatar: the photo or the initials */
  avatar: 'user-avatar',
  /** «إعداداتي»: the name, its pencil, the inline field, save / cancel */
  me: {
    name: 'me-name', edit: 'me-name-edit', input: 'me-name-input', save: 'me-name-save', cancel: 'me-name-cancel',
    /**
     * the profile card (photo, name, «تغيير كلمة المرور»), that button, and the «اللغة والأرقام», «المظهر»,
     * «القوائم والصفحة الرئيسية» and «الإشعارات» cards
     */
    profile: 'me-profile', password: 'change-password', language: 'me-language', appearance: 'me-appearance', lists: 'me-lists',
    notif: 'me-notif',
  },
  /** the avatar editor: «تغيير الصورة», «إزالة الصورة», the consent switch, its stamp */
  editor: { change: 'avatar-change', remove: 'avatar-remove', consent: 'avatar-consent', stamp: 'avatar-consent-stamp', disabledHint: 'avatar-upload-off' },
  /** the crop dialog: the file input, rotate, save */
  crop: { dialog: 'avatar-crop', file: 'avatar-crop-file', rotate: 'avatar-crop-rotate', save: 'avatar-crop-save' },
  /** the users list: «الملف الشخصي» of a row, the dialog and its name field */
  users: {
    profile: (userId: number) => `user-profile-${userId}`, dialog: 'user-profile-dialog', name: 'user-profile-name', save: 'user-profile-save',
    /** «مستخدم جديد», the users table, and the ⋮ cell of the first row that has one (not the owner, not me) */
    add: 'user-add', table: 'users-table', rowActions: 'users-row-actions',
  },
  /** «الأدوار والصلاحيات»: «دور جديد», the role chips, the permissions matrix, «صلاحيات خاصة» */
  roles: { add: 'role-add', list: 'roles-list', matrix: 'perm-matrix', special: 'roles-special' },
} as const;
