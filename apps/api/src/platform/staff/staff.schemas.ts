import { PLATFORM_ROLES, type PlatformStaffCreateRequest } from '@ecms/shared';
import { z } from 'zod';

/** POST API.platform.staff.create (PlatformStaffCreateRequest). The password is never sent: it is generated. */
export const PlatformStaffCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(200).transform((e) => e.trim().toLowerCase()),
  role: z.enum(PLATFORM_ROLES),
  /** Egyptian mobile in any accepted spelling (checked with normalizeEgMobile), or null */
  phone: z.string().trim().max(32).optional().nullable(),
}).strict() satisfies z.ZodType<PlatformStaffCreateRequest, unknown>;
export type PlatformStaffCreateBody = z.infer<typeof PlatformStaffCreateSchema>;
