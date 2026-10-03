import { z } from 'zod';
import { DEFAULT_IMPORT_OPTIONS } from '@ecms/shared';

const MappingEntrySchema = z.object({
  field: z.string().min(1).max(64),
  lookupKey: z.string().min(1).max(64).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const ImportOptionsSchema = z.object({
  upsertKey: z.string().max(200).nullable().optional(),
  onExisting: z.enum(['update', 'skip', 'error']).default('update'),
  dateOrder: z.enum(['dmy', 'ymd', 'mdy']).default('dmy'),
  onError: z.enum(['abort', 'skip']).default('abort'),
});

/** Body of POST /api/import/:jobId/validate and /commit (ImportRunRequest). */
export const ImportRunSchema = z.object({
  mapping: z.record(z.string().regex(/^\d{1,3}$/), MappingEntrySchema.nullable()),
  options: ImportOptionsSchema.default({ ...DEFAULT_IMPORT_OPTIONS }),
  saveTemplate: z.object({ name: z.string().trim().min(1).max(80) }).nullable().optional(),
});
export type ImportRunBody = z.infer<typeof ImportRunSchema>;

const headerRow = z.coerce.number().int().min(1).max(50);

/** Multipart text fields sent with the upload. */
export const ImportUploadFieldsSchema = z.object({
  sheet: z.string().trim().min(1).max(100).optional(),
  headerRow: headerRow.optional(),
});
export type ImportUploadFields = z.infer<typeof ImportUploadFieldsSchema>;

/** Body of POST /api/import/:jobId/sheet. */
export const ImportSheetSchema = z.object({
  sheet: z.string().trim().min(1).max(100).optional(),
  headerRow: headerRow.default(1),
});
export type ImportSheetBody = z.infer<typeof ImportSheetSchema>;

export const TemplateQuerySchema = z.object({ lang: z.enum(['ar', 'en']).optional() });
