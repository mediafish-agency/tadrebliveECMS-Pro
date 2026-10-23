/**
 * One JSON line per event on stdout (journald: `journalctl -u ecms-transcode`). A logged URL keeps its origin and path
 * only (a presigned URL's query is its signature); the worker token and the content keys are never handed to the
 * logger (docs/PHASE9-LMS-PLAN.md §11.5; test/job.spec.ts greps every line of a full job for them).
 */

export type Level = 'info' | 'warn' | 'error';
export type LogFields = Record<string, string | number | boolean | null | undefined | string[]>;
export type Logger = (level: Level, msg: string, fields?: LogFields) => void;

const URL_RE = /\bhttps?:\/\/[^\s"'<>]+/gi;

/** A URL without its query and fragment (a presigned URL's signature never reaches a log line). */
export function scrubUrl(u: string): string {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`;
  } catch {
    return '<url>';
  }
}

/** Any URL inside a text scrubbed; long texts cut. */
export const scrubText = (s: string, max = 400): string => s.replace(URL_RE, (m) => scrubUrl(m)).slice(0, max);

export function makeLogger(write: (line: string) => void = (l) => process.stdout.write(`${l}\n`)): Logger {
  return (level, msg, fields = {}) => {
    const out: Record<string, unknown> = { t: new Date().toISOString(), level, msg: scrubText(msg) };
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      out[k] = typeof v === 'string' ? scrubText(v) : Array.isArray(v) ? v.map((x) => scrubText(x)) : v;
    }
    write(JSON.stringify(out));
  };
}

/** Sanitize a failure detail for POST fail: ≤ 300 characters, no URL, no path (the API refuses both). */
export function failDetail(s: string, workDir?: string): string {
  let d = s;
  if (workDir) d = d.split(workDir).join('<work>');
  d = d.replace(URL_RE, '<url>').replace(/(?:\/[\w.@-]+){2,}/g, '<path>').replace(/\s+/g, ' ').trim();
  return d.slice(0, 300) || 'error';
}
