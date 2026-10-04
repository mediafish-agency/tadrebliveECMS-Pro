import { DEFAULT_REMINDER_TEMPLATES, type ReminderKind } from '@ecms/shared';

/** A template equal to the built-in default is stored as null, so the center follows future wording fixes. */
export function templatePatch(kind: ReminderKind, value: string): string | null {
  const v = value.replace(/\r\n?/g, '\n').trim();
  return !v || v === DEFAULT_REMINDER_TEMPLATES[kind].trim() ? null : v;
}

/**
 * Put `token` over the selection [start, end) of `value` as a word of its own: a space before it (unless the text
 * before ends with one), a space after it (unless whitespace or punctuation follows). Returns the new text and the
 * cursor position right after the token.
 */
export function insertToken(value: string, start: number, end: number, token: string): { value: string; caret: number } {
  const s = Math.max(0, Math.min(start, value.length));
  const e = Math.max(s, Math.min(end, value.length));
  const before = value.slice(0, s);
  const after = value.slice(e);
  const pad = before && !/\s$/.test(before) ? ' ' : '';
  const padAfter = after && !/^[\s،؛؟.,:;!?)]/.test(after) ? ' ' : '';
  return { value: before + pad + token + padAfter + after, caret: s + pad.length + token.length + padAfter.length };
}
