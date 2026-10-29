/**
 * «الحسابات» shared helpers (docs/ACCOUNTING.md §10.1): which stored reconciliation stops the go-live without an
 * acknowledgement — a failed check other than the queue (the go-live posts what is queued first).
 */
import { describe, expect, it } from 'vitest';
import { reconcileBlocksGoLive, type AccReconciliation } from '../src/index.js';

const run = (checks: { key: string; ok: boolean }[]): AccReconciliation =>
  ({ asOf: '2026-10-29', ok: checks.every((c) => c.ok), checks: checks.map((c) => ({ ...c, ledger: 0, subledger: 0, diff: 0, details: [] })) }) as unknown as AccReconciliation;

describe('reconcileBlocksGoLive', () => {
  it('no run, or every check ok: nothing to acknowledge', () => {
    expect(reconcileBlocksGoLive(null)).toBe(false);
    expect(reconcileBlocksGoLive(run([{ key: 'balanced', ok: true }, { key: 'students_ar', ok: true }]))).toBe(false);
  });
  it('only the queue failed: nothing to acknowledge (the go-live posts it first)', () => {
    expect(reconcileBlocksGoLive(run([{ key: 'students_ar', ok: true }, { key: 'queue', ok: false }]))).toBe(false);
  });
  it('any other failed check: the acknowledgement is needed', () => {
    expect(reconcileBlocksGoLive(run([{ key: 'students_ar', ok: false }, { key: 'queue', ok: true }]))).toBe(true);
    expect(reconcileBlocksGoLive(run([{ key: 'inventory', ok: false }, { key: 'queue', ok: false }]))).toBe(true);
  });
});
