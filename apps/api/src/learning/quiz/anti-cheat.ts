/**
 * The anti-cheat FLAGS of an attempt (Q2; docs/PHASE9-LMS-PLAN.md §8.6; @ecms/shared LRN_ATTEMPT_FLAG_KINDS): SIGNALS for
 * a teacher to look at, never proof and NEVER an automatic fail — nothing here changes a score, a status or a result.
 * They live in `lrn_attempts.flags` (jsonb, numbers):
 *   - the client's counters (AttemptEvents, sent with the autosave; only while the quiz's antiCheat.recordEvents is on):
 *     hidden / blur / fullscreen_exit / copy / paste / context_menu / other_tab, and `hidden_ms` (the time away, shown
 *     with «خرج من صفحة الاختبار»; not a flag of its own);
 *   - the server's: `device_change` (another sign-in — a portal session family — wrote to the attempt), `reconnects`
 *     (the writes came from another address: the /64 for IPv6, salted by the attempt's day), `fast_answers` (the median
 *     time per answered question under antiCheat.fastAnswerSec, at submit: one-per-page from the saves' times, otherwise
 *     the attempt's time away from the page excluded ÷ the questions answered; 3 answers at least), `same_pattern` (at
 *     submit: an earlier finalized attempt of the quiz by ANOTHER student gave the same responses to ≥ 90 % of at least
 *     5 common questions, at least 3 of them the same WRONG response — the value is that attempt's id).
 *   - bookkeeping, never shown: keys starting with `_` (the session / address fingerprints, the median) and P1's
 *     `extraAttempts` (staff's «إتاحة محاولة إضافية»).
 * P1 stored the client's counters under their AttemptEvents names (camelCase): `signalFlags` reads both.
 */
import { createHash } from 'node:crypto';
import { LRN_ATTEMPT_FLAG_KINDS, type AttemptEvents, type LrnAttemptFlagKind } from '@ecms/shared';
import { ipHash, limitAddress } from '../../commerce/common/keys.js';

/** AttemptEvents → the stored flag key. */
export const EVENT_FLAGS: Readonly<Record<keyof AttemptEvents, string>> = {
  hidden: 'hidden', hiddenMs: 'hidden_ms', blur: 'blur', fullscreenExit: 'fullscreen_exit', copy: 'copy', paste: 'paste',
  contextMenu: 'context_menu', otherTab: 'other_tab',
};
/** P1's stored names (before Q2) → the flag kinds. */
const LEGACY: Readonly<Record<string, string>> = { hiddenMs: 'hidden_ms', fullscreenExit: 'fullscreen_exit', contextMenu: 'context_menu', otherTab: 'other_tab' };
const KINDS: ReadonlySet<string> = new Set(LRN_ATTEMPT_FLAG_KINDS);

/** The flags a teacher sees: the signal kinds with a positive value (+ `hidden_ms` beside `hidden`). */
export function signalFlags(stored: Record<string, number> | null | undefined): Partial<Record<LrnAttemptFlagKind | 'hidden_ms', number>> {
  const out: Record<string, number> = {};
  for (const [k0, v] of Object.entries(stored ?? {})) {
    const k = LEGACY[k0] ?? k0;
    if (typeof v !== 'number' || !(v > 0)) continue;
    if (KINDS.has(k) || k === 'hidden_ms') out[k] = (out[k] ?? 0) + v;
  }
  if (!out['hidden']) delete out['hidden_ms'];
  return out;
}

/** The flags after a batch of client counters (each added; capped). */
export function addEvents(flags: Record<string, number>, events: AttemptEvents): Record<string, number> {
  const out = { ...flags };
  for (const [k, n] of Object.entries(events) as [keyof AttemptEvents, number | undefined][]) {
    const key = EVENT_FLAGS[k];
    if (!key || typeof n !== 'number' || !(n > 0)) continue;
    out[key] = Math.min(1e9, (out[key] ?? 0) + n);
  }
  return out;
}

const fp = (s: string): number => parseInt(createHash('sha256').update(s).digest('hex').slice(0, 8), 16);

/** The session and address fingerprints of a write (the address salted by the attempt's day: stable during it). */
export function writerPrint(familyId: string | null | undefined, ip: string | null | undefined, startedAt: Date | string): { fam: number | null; ip: number | null } {
  const h = ipHash(limitAddress(ip), new Date(startedAt));
  return { fam: familyId ? fp(`fam:${familyId}`) : null, ip: h ? fp(`ip:${h}`) : null };
}

/** The flags after a write by `print`: the first write records it; a different one counts device_change / reconnects. */
export function noteWriter(flags: Record<string, number>, print: { fam: number | null; ip: number | null }): Record<string, number> {
  const out = { ...flags };
  if (print.fam !== null) {
    if (out['_fam'] === undefined) out['_fam'] = print.fam;
    else if (out['_fam'] !== print.fam) {
      out['device_change'] = (out['device_change'] ?? 0) + 1;
      out['_fam'] = print.fam;
    }
  }
  if (print.ip !== null) {
    if (out['_ip'] === undefined) out['_ip'] = print.ip;
    else if (out['_ip'] !== print.ip) {
      out['reconnects'] = (out['reconnects'] ?? 0) + 1;
      out['_ip'] = print.ip;
    }
  }
  return out;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * The median time per answered question (ms), or null below 3 answers. One per page (`cursor`): each answer's time is
 * from the previous save (the start for the first) — `next` saves one question at a time; otherwise the attempt's time
 * minus its time away from the page, shared by the answers.
 */
export function medianAnswerMs(o: { cursor: boolean; startedAt: number; submittedAt: number; hiddenMs: number; saves: { itemNo: number; savedAt: number; answered: boolean }[] }): number | null {
  const answered = o.saves.filter((s) => s.answered);
  if (answered.length < 3) return null;
  if (o.cursor) {
    const ordered = [...o.saves].sort((a, b) => a.itemNo - b.itemNo);
    const times: number[] = [];
    let prev = o.startedAt;
    for (const s of ordered) {
      if (s.answered) times.push(Math.max(0, s.savedAt - prev));
      prev = Math.max(prev, s.savedAt);
    }
    return median(times);
  }
  return Math.max(0, o.submittedAt - o.startedAt - Math.max(0, o.hiddenMs)) / answered.length;
}

/** Does a pair of attempts look copied (see the file comment)? */
export const samePattern = (m: { common: number; same: number; wrongSame: number }): boolean =>
  m.common >= 5 && m.same / m.common >= 0.9 && m.wrongSame >= 3;
