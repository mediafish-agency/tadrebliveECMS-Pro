import { z } from 'zod';
import type { Domain } from '@ecms/shared';

/**
 * Request body shapes for the generic engine (structure only — domains, fields and orders are
 * validated against the registry by the query compiler, values by the write validator).
 */
const active = z.enum(['active', 'archived', 'all']).optional();
/** Domain tree (array leaf or {and|or|not} object); deep validation happens in the domain compiler. */
const domain = z
  .custom<Domain>((v) => v !== null && typeof v === 'object', { message: 'domain_invalid' })
  .nullish()
  .transform((v) => v ?? undefined);
const text = (max: number) => z.string().max(max).nullish().transform((v) => v ?? undefined);

export const SearchBody = z.object({
  domain,
  search: text(200),
  order: text(300),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
  limit: z.coerce.number().int().min(1).max(10_000).optional(),
  fields: z.array(z.string().max(64)).max(120).optional(),
  active,
});

export const ReadGroupBody = z.object({
  domain,
  search: text(200),
  groupBy: z.array(z.string().max(80)).min(1).max(2),
  sums: z.array(z.string().max(64)).max(20).optional(),
  active,
  limit: z.coerce.number().int().min(1).max(10_000).optional(),
});

export const NameSearchBody = z.object({
  q: text(200),
  domain,
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const BULK_MAX = 10_000;
/**
 * Cap of a bulk request that writes record by record or holds row locks for a field update: bulk 'update'
 * on any model, archive/unarchive on models with update hooks (422 bulk_too_large beyond it).
 */
export const BULK_PER_RECORD_MAX = 500;

export const BulkBody = z.object({
  ids: z.array(z.number().int().positive()).max(BULK_MAX).optional(),
  domain,
  search: text(200),
  action: z.enum(['archive', 'unarchive', 'delete', 'update']),
  values: z.record(z.string(), z.unknown()).optional(),
});

export const ExportBody = z.object({
  domain,
  search: text(200),
  order: text(300),
  ids: z.array(z.number().int().positive()).max(50_000).optional(),
  fields: z.array(z.string().max(64)).min(1).max(120),
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  lang: z.enum(['ar', 'en']).default('ar'),
  keys: z.boolean().optional(),
  active,
});

/** Create/update bodies are validated per model (write/validator.ts); here only "is an object". */
export const RecordBody = z.record(z.string(), z.unknown());

export type SearchBodyT = z.infer<typeof SearchBody>;
export type ReadGroupBodyT = z.infer<typeof ReadGroupBody>;
export type NameSearchBodyT = z.infer<typeof NameSearchBody>;
export type BulkBodyT = z.infer<typeof BulkBody>;
export type ExportBodyT = z.infer<typeof ExportBody>;
