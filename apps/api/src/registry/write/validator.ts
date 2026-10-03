import { UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import { isWritable, type FieldDef } from '@ecms/shared';
import type { Values } from '../hooks.js';
import type { ModelBinding } from '../model-registry.js';
import { coerceWriteValue, isBlank, type Coerced, type WriteIssueCode } from './coerce.js';
import { ISSUE_MESSAGES, VALIDATION_MESSAGE } from './messages.js';

export type WriteMode = 'create' | 'update';

export interface WriteIssue {
  path: string;
  code: string;
  message?: { ar: string; en: string };
}

/** "Leave this column out of the statement" (DB default applies on insert); stripped from the output. */
const OMIT = undefined;

const cache = new Map<string, z.ZodType<Values>>();

/** Writable registry fields of a model (not readonly, not computed, not import-only). */
export function writableFields(b: ModelBinding): [string, FieldDef][] {
  return Object.entries(b.meta.fields).filter(([k, f]) => isWritable(f) && !!b.columns[k]);
}

function blankValue(b: ModelBinding, key: string, f: FieldDef, raw: unknown, mode: WriteMode): Coerced | undefined {
  const col = b.columns[key];
  const notNull = !!col?.notNull;
  if (raw === undefined) {
    if (mode === 'update') return OMIT;
    if (f.default !== undefined) return coerceWriteValue(key, f, f.default);
    if (f.required || (notNull && !col?.hasDefault)) return { ok: false, code: 'required' };
    return OMIT;
  }
  // explicitly blanked (null / '')
  if (f.type === 'tags') return { ok: true, value: [] };
  if (f.required) return { ok: false, code: 'required' };
  if (notNull) return mode === 'create' && col?.hasDefault ? OMIT : { ok: false, code: 'required' };
  return { ok: true, value: null };
}

function fieldSchema(b: ModelBinding, key: string, f: FieldDef, mode: WriteMode) {
  return z.unknown().optional().transform((raw, ctx) => {
    const r = isBlank(raw) ? blankValue(b, key, f, raw, mode) : coerceWriteValue(key, f, raw);
    if (r === OMIT) return OMIT;
    if (!r.ok) {
      ctx.addIssue(r.code);
      return z.NEVER;
    }
    return r.value;
  });
}

/**
 * zod validator built from the registry FieldDefs: only writable fields (others are stripped), type
 * coercion, Egyptian validators (mobile/phone → E.164, national ID), selection options, min/max/maxLen,
 * required (create) / not-blankable (update).
 */
export function writeSchema(b: ModelBinding, mode: WriteMode): z.ZodType<Values> {
  const key = `${b.meta.scope}:${b.meta.name}:${mode}`;
  let schema = cache.get(key);
  if (!schema) {
    const shape: Record<string, z.ZodType> = {};
    for (const [k, f] of writableFields(b)) shape[k] = fieldSchema(b, k, f, mode);
    schema = z.object(shape).transform((obj) => {
      const out: Values = {};
      for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
      return out;
    });
    cache.set(key, schema);
  }
  return schema;
}

export function issue(path: string, code: WriteIssueCode | string): WriteIssue {
  const message = (ISSUE_MESSAGES as Record<string, WriteIssue['message']>)[code];
  return message ? { path, code, message } : { path, code };
}

export function validationError(issues: WriteIssue[]): UnprocessableEntityException {
  return new UnprocessableEntityException({ statusCode: 422, code: 'validation', message: VALIDATION_MESSAGE, issues });
}

/** Validate a create/update body; throws 422 `{code:'validation', issues:[{path, code, message}]}`. */
export function validateWrite(b: ModelBinding, body: unknown, mode: WriteMode): Values {
  const r = writeSchema(b, mode).safeParse(body ?? {});
  if (r.success) return r.data;
  throw validationError(r.error.issues.map((i) => issue(i.path.map(String).join('.'), i.code === 'custom' ? i.message : i.code)));
}
