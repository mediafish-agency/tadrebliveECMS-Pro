import type { L } from './i18n.js';
import type { ModelDef } from './model.js';
import { normalizeHeader } from './eg/arabic.js';

/** column index (0-based) → mapped field, or null to skip the column */
export interface ImportMappingEntry {
  field: string;
  /** many2one: which relation importKey to match on (default: try all in order) */
  lookupKey?: string;
  /** 0..1 auto-mapping confidence (1 exact, 0.7 partial) */
  confidence?: number;
}
export type ImportMapping = Record<number, ImportMappingEntry | null>;

export interface ImportColumn {
  index: number;
  header: string;
  samples: string[];
}

export interface ImportUploadResponse {
  jobId: string;
  model: string;
  fileName: string;
  sheets: string[];
  sheet: string;
  headerRow: number;
  rowCount: number;
  columns: ImportColumn[];
  suggested: ImportMapping;
  templates: { id: number; name: string }[];
  matchedTemplateId?: number | null;
}

export interface ImportOptions {
  /** field key(s) joined by '+' identifying existing records, e.g. 'code' or 'nameAr+guardianPhone'; null = create only */
  upsertKey?: string | null;
  onExisting: 'update' | 'skip' | 'error';
  dateOrder: 'dmy' | 'ymd' | 'mdy';
  /** abort = all-or-nothing (default); skip = import valid rows, report the rest */
  onError: 'abort' | 'skip';
}

export const DEFAULT_IMPORT_OPTIONS: ImportOptions = { upsertKey: null, onExisting: 'update', dateOrder: 'dmy', onError: 'abort' };

export interface ImportRunRequest {
  mapping: ImportMapping;
  options: ImportOptions;
  /** save the mapping as a reusable template */
  saveTemplate?: { name: string } | null;
}

export interface ImportRowError {
  /** 1-based spreadsheet row number (as the user sees it in Excel) */
  row: number;
  column?: number;
  field?: string;
  value?: unknown;
  code: string;
  message: L;
}

export interface ImportValidateResponse {
  total: number;
  valid: number;
  invalid: number;
  toCreate: number;
  toUpdate: number;
  errors: ImportRowError[];
  errorFileUrl?: string | null;
}

export interface ImportCommitResponse {
  jobId: string;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  errors: ImportRowError[];
  errorFileUrl?: string | null;
  /** id of the import_jobs history row */
  importJobId?: number;
}

export const IMPORT_LIMITS = { maxBytes: 5 * 1024 * 1024, maxRows: 10_000, maxColumns: 60, batch: 500 } as const;
/** Headers ignored by auto-mapping (columns added by our own error file). */
export const IMPORT_IGNORED_HEADERS = ['سبب الخطأ', 'error', 'errors'];

/** Order-independent signature of a header row (to auto-apply saved templates). */
export function headerSignature(headers: string[]): string {
  return headers.map(normalizeHeader).filter(Boolean).sort().join('|');
}

/**
 * Suggest a column→field mapping by matching normalized headers against the field key,
 * Arabic/English labels and import aliases. Each field is used at most once.
 */
export function suggestMapping(model: ModelDef, headers: string[]): ImportMapping {
  const candidates: { field: string; keys: string[] }[] = Object.entries(model.fields)
    .filter(([, f]) => f.imp)
    .map(([key, f]) => ({
      field: key,
      keys: [key, f.label.ar, f.label.en, ...(f.aliases ?? [])].map(normalizeHeader).filter(Boolean),
    }));
  const ignored = new Set(IMPORT_IGNORED_HEADERS.map(normalizeHeader));
  // A column of our own export that is not importable (computed money, created on, …) is never guessed into another
  // field by a partial match (e.g. «المتأخرات» is not «متأخرات سابقة»).
  const notImportable = new Set(
    Object.values(model.fields).filter((f) => !f.imp).flatMap((f) => [f.label.ar, f.label.en]).map(normalizeHeader).filter(Boolean),
  );
  const used = new Set<string>();
  const out: ImportMapping = {};
  // pass 1: exact matches; pass 2: partial (contains) matches
  for (const pass of [1, 2] as const) {
    headers.forEach((h, index) => {
      if (out[index]) return;
      const nh = normalizeHeader(h ?? '');
      if (!nh || ignored.has(nh)) return;
      if (pass === 2 && notImportable.has(nh)) return;
      for (const c of candidates) {
        if (used.has(c.field)) continue;
        const hit = pass === 1 ? c.keys.includes(nh) : c.keys.some((k) => k.length >= 3 && (nh.includes(k) || k.includes(nh)));
        if (hit) {
          out[index] = { field: c.field, confidence: pass === 1 ? 1 : 0.7 };
          used.add(c.field);
          break;
        }
      }
    });
  }
  headers.forEach((_, i) => {
    if (!(i in out)) out[i] = null;
  });
  return out;
}
