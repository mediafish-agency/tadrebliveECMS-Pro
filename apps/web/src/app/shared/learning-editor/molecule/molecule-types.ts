import type { LrnImageWidth } from '@ecms/shared';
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
