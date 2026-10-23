import type { LrnImageWidth } from '@ecms/shared';
import type { LrnEditorMedia } from '../lrn-editor-media';

/** The diagram node's attributes as the editor holds them (content.ts LrnDiagramNode). */
export interface LrnDiagramAttrs {
  diagramId: number | null;
  version: number | null;
  alt: string;
  width: LrnImageWidth;
}

/** «رسم توضيحي» (diagram.dialog.ts, its own lazy chunk): a new diagram (attrs null) or the node's. */
export interface LrnDiagramDialogData {
  attrs: LrnDiagramAttrs | null;
  media: LrnEditorMedia;
}

/** The node's new attributes (a saved version), or delete the node. */
export type LrnDiagramDialogResult = { attrs: LrnDiagramAttrs } | { delete: true };
