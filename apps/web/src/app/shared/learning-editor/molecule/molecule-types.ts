import { LEARNING_ERRORS, LRN_MOLECULE_REASONS, LRN_MOLECULE_REASON_LABELS, type L, type LrnImageWidth, type LrnMoleculeReason } from '@ecms/shared';
import type { LrnEditorMedia } from '../lrn-editor-media';

/** The molecule node's attributes as the editor holds them (content.ts LrnMoleculeNode). */
export interface LrnMoleculeAttrs {
  smiles: string;
  mediaId: number | null;
  alt: string;
  width: LrnImageWidth;
}

/** «صيغة بنائية» (molecule.dialog.ts, its own lazy chunk): a new structure (attrs null) or the node's. */
export interface LrnMoleculeDialogData {
  attrs: LrnMoleculeAttrs | null;
  media: LrnEditorMedia;
}

export type LrnMoleculeDialogResult = { attrs: LrnMoleculeAttrs } | { delete: true };

/**
 * The sentence the dialog shows for a refused «عرض الصيغة» (security review #1: fixed codes, both languages): a
 * structure's reason (422 learn_molecule_invalid {reason}: LRN_MOLECULE_REASON_LABELS), the drawing queue full (503
 * learn_molecule_busy) or the center's day used up (429 learn_molecule_limit); null for anything else (the toast's).
 */
export function moleculeErrorText(err: unknown): L | null {
  const e = (err as { error?: { code?: unknown; details?: { reason?: unknown } } } | null)?.error;
  const code = typeof e?.code === 'string' ? e.code : '';
  if (code === 'learn_molecule_invalid') {
    const reason = e?.details?.reason;
    return (LRN_MOLECULE_REASONS as readonly unknown[]).includes(reason) ? LRN_MOLECULE_REASON_LABELS[reason as LrnMoleculeReason] : LRN_MOLECULE_REASON_LABELS.unreadable;
  }
  if (code === 'validation') return LRN_MOLECULE_REASON_LABELS.unreadable;
  if (code === 'learn_molecule_busy' || code === 'learn_molecule_limit') return LEARNING_ERRORS[code].message;
  return null;
}
