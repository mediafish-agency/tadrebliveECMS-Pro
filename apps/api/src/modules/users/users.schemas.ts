import { z } from 'zod';

const roleIds = z.array(z.number().int().positive()).max(20).refine((ids) => new Set(ids).size === ids.length, 'duplicate_roles');
const password = z.string().min(8, 'password_too_short').max(128);

/** POST /api/users */
export const CreateUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  /** username; defaults to the local mobile number (01XXXXXXXXX) */
  login: z.string().trim().min(3).max(64).optional(),
  phone: z.string().trim().max(32).optional().nullable(),
  email: z.email().max(200).optional().nullable(),
  /** generated (and returned once) when omitted */
  password: password.optional(),
  roleIds: roleIds.default([]),
  teacherId: z.number().int().positive().optional().nullable(),
}).strict();
export type CreateUserBody = z.infer<typeof CreateUserSchema>;

/** PUT /api/users/:id/roles */
export const SetRolesSchema = z.object({ roleIds }).strict();
export type SetRolesBody = z.infer<typeof SetRolesSchema>;

/** POST /api/users/:id/password — omit `password` to generate one (returned once). */
export const SetPasswordSchema = z.object({ password: password.optional() }).strict();
export type SetPasswordBody = z.infer<typeof SetPasswordSchema>;

export interface CreateUserResponse {
  id: number;
  name: string;
  login: string;
  /** only when it was generated — shown ONCE */
  password: string | null;
}

export interface UserRolesResponse {
  userId: number;
  roleIds: number[];
  roles: { id: number; key: string; nameAr: string; nameEn: string | null }[];
}

export interface SetPasswordResponse {
  ok: true;
  /** only when it was generated — shown ONCE */
  password: string | null;
}

/** PATCH /api/me/profile (MyProfilePatch): the name's rules are normalizeStaffName's (422 name_invalid). */
export const MyProfilePatchSchema = z.object({
  name: z.string().max(400).optional(),
  portalPhotoConsent: z.boolean().optional(),
}).strict();
export type MyProfilePatchBody = z.infer<typeof MyProfilePatchSchema>;

/** PUT /api/users/:id/avatar/consent (UserAvatarConsentRequest) */
export const UserAvatarConsentSchema = z.object({ consent: z.boolean() }).strict();
export type UserAvatarConsentBody = z.infer<typeof UserAvatarConsentSchema>;
