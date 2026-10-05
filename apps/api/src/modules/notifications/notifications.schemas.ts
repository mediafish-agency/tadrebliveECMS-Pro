import { z } from 'zod';
import { NOTIF_CATEGORIES, NOTIF_LIMITS } from '@ecms/shared';

const flag = z.enum(['1', 'true', '0', 'false']).transform((v) => v === '1' || v === 'true');

export const ListQuerySchema = z.object({
  before: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(NOTIF_LIMITS.pageSizeMax).optional(),
  unread: flag.optional(),
  category: z.enum(NOTIF_CATEGORIES).optional(),
});

export const PollQuerySchema = z.object({
  after: z.coerce.number().int().min(0).optional(),
});

export const ReadAllSchema = z.object({ category: z.enum(NOTIF_CATEGORIES).optional() }).nullish();

export const AnnouncementSchema = z.object({
  title: z.string().min(1).max(NOTIF_LIMITS.announcementTitleMax),
  body: z.string().min(1).max(NOTIF_LIMITS.announcementBodyMax),
  audience: z.union([
    z.object({ all: z.literal(true) }).strict(),
    z.object({ roles: z.array(z.string().min(1).max(64)).min(1).max(20) }).strict(),
  ]),
});
