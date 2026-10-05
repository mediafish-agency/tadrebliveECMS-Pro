import { z } from 'zod';
import { NOTIF_CATEGORIES, NOTIF_LIMITS } from '@ecms/shared';

const flag = z.enum(['1', 'true', '0', 'false']).transform((v) => v === '1' || v === 'true');

/** A notification id (bigint in SQL, a safe JS number on the wire): anything else is a 422, never a 500. */
const cursor = z.coerce.number().int().max(Number.MAX_SAFE_INTEGER);

/** `:id` path parameter: digits only, 1 … Number.MAX_SAFE_INTEGER. */
export const IdParamSchema = z.string().regex(/^\d{1,16}$/).transform(Number).refine((n) => n > 0 && Number.isSafeInteger(n));

export const ListQuerySchema = z.object({
  before: cursor.positive().optional(),
  limit: z.coerce.number().int().min(1).max(NOTIF_LIMITS.pageSizeMax).optional(),
  unread: flag.optional(),
  category: z.enum(NOTIF_CATEGORIES).optional(),
});

export const PollQuerySchema = z.object({
  after: cursor.min(0).optional(),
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
