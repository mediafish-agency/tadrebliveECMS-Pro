/**
 * «صيغة بنائية»'s refusals (Phase 9b security review #1): the dialog shows a fixed sentence per code — the structure's
 * reason, the busy queue, the center's day — in both languages; anything else is the toast's.
 */
import { describe, expect, it } from 'vitest';
import { LEARNING_ERRORS, LRN_MOLECULE_REASONS, LRN_MOLECULE_REASON_LABELS } from '@ecms/shared';
import { moleculeErrorText } from './molecule-types';

const http = (code: string, details?: unknown) => ({ error: { code, ...(details ? { details } : {}) } });

describe('moleculeErrorText', () => {
  it('each reason of learn_molecule_invalid has its own sentence (Arabic and English)', () => {
    for (const reason of LRN_MOLECULE_REASONS) {
      const t = moleculeErrorText(http('learn_molecule_invalid', { reason }));
      expect(t, reason).toBe(LRN_MOLECULE_REASON_LABELS[reason]);
      expect(t!.ar.length, reason).toBeGreaterThan(10);
      expect(t!.en.length, reason).toBeGreaterThan(10);
    }
    expect(moleculeErrorText(http('learn_molecule_invalid', { reason: 'too_many_neighbours' }))!.ar).toContain('8');
    expect(moleculeErrorText(http('learn_molecule_invalid', { reason: 'nope' }))).toBe(LRN_MOLECULE_REASON_LABELS.unreadable);
    expect(moleculeErrorText(http('validation'))).toBe(LRN_MOLECULE_REASON_LABELS.unreadable);
  });

  it('the busy queue and the center\'s day: their own messages; other errors go to the toast', () => {
    expect(moleculeErrorText(http('learn_molecule_busy'))).toBe(LEARNING_ERRORS.learn_molecule_busy.message);
    expect(moleculeErrorText(http('learn_molecule_limit', { limit: 300 }))).toBe(LEARNING_ERRORS.learn_molecule_limit.message);
    expect(LEARNING_ERRORS.learn_molecule_busy.status).toBe(503);
    expect(LEARNING_ERRORS.learn_molecule_limit.status).toBe(429);
    expect(moleculeErrorText(http('learn_quota_exceeded'))).toBeNull();
    expect(moleculeErrorText(new Error('network'))).toBeNull();
    expect(moleculeErrorText(null)).toBeNull();
  });
});
