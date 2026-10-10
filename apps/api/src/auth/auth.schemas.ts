import type { PlatformTotpConfirmRequest, PlatformTotpDisableRequest } from '@ecms/shared';
import { z } from 'zod';

export const LoginSchema = z.object({
  login: z.string().trim().min(1, { error: 'required' }).max(200),
  password: z.string().min(1, { error: 'required' }).max(200),
  /** platform staff with two-step verification (A4): the 6-digit code or a recovery code, after a 401 totp_required */
  totp: z.string().max(40).optional(),
});

export const ChangePasswordSchema = z.object({
  current: z.string().min(1, { error: 'required' }).max(200),
  next: z.string().min(8, { error: 'password_too_short' }).max(200),
}).refine((v) => v.current !== v.next, { path: ['next'], error: 'password_unchanged' });

/** POST API.auth.totp.confirm / recoveryCodes (PlatformTotpConfirmRequest). */
export const TotpCodeSchema = z.object({
  code: z.string().trim().min(1, { error: 'required' }).max(40),
}).strict() satisfies z.ZodType<PlatformTotpConfirmRequest, unknown>;

/** POST API.auth.totp.disable (PlatformTotpDisableRequest): the password and a current code or a recovery code. */
export const TotpDisableSchema = z.object({
  password: z.string().min(1, { error: 'required' }).max(200),
  code: z.string().trim().min(1, { error: 'required' }).max(40),
}).strict() satisfies z.ZodType<PlatformTotpDisableRequest, unknown>;

/**
 * POST /api/platform/staff/:id/reset-totp (the owner): no body for another member; for the owner's own account the
 * password and a code or a recovery code (PlatformTotpDisableRequest).
 */
export const StaffTotpResetSchema = z.object({
  password: z.string().min(1).max(200).optional(),
  code: z.string().trim().min(1).max(40).optional(),
}).strict();
