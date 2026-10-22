import type { Signal } from '@angular/core';
import type { LrnImageWidth } from '@ecms/shared';

/**
 * What the editor's node views ask of their editor (provided by `<ecms-lrn-editor>`, useExisting): open the equation
 * popover or the image dialog for the node at a position, and the public variants of an image id (the document's
 * docMedia, this session's uploads, else fetched once). A separate file: the node views and the editor import it
 * without a cycle.
 */
export abstract class LrnEditorBridge {
  /** edit the formula / chemistry node at `pos` */
  abstract editFormula(pos: number): void;
  /** edit the image node at `pos` (alt text, width, caption, delete) */
  abstract editImage(pos: number): void;
  /** the variants of image `mediaId` (null while unknown) */
  abstract imageVariants(mediaId: number | null): Signal<{ w: number; path: string }[] | null>;
  /** the editor's labels (the `learning` scope, already translated) */
  abstract text(key: string, params?: Record<string, unknown>): string;
  /** Phase 9b (depth): edit the diagram / molecule node at `pos` */
  abstract editDiagram(pos: number): void;
  abstract editMolecule(pos: number): void;
  /** a diagram version's files: its SVG + its background's variants (docMedia's `d<id>v<n>`; null while unknown) */
  abstract diagramFiles(diagramId: number | null, version: number | null): Signal<{ w: number; path: string }[] | null>;
}

/** The image node's attributes as the editor holds them. */
export interface LrnImageAttrs {
  mediaId: number | null;
  alt: string;
  width: LrnImageWidth;
  caption: string | null;
}
