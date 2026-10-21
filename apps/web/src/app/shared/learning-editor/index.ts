/**
 * «التعلّم» authoring kit (L-W1): the content editor and its dialogs. STAFF-ONLY — TipTap, ProseMirror, MathLive (its own
 * lazy import) and the cropper live here; nothing under features/portal/** or shared/learning-content/** may import
 * this folder (learning-bundle.spec.ts).
 */
export { LrnEditor } from './lrn-editor';
export { LrnEditorMedia } from './lrn-editor-media';
export { toLrnDoc, fromLrnDoc, type TipTapJson } from './lrn-doc-mapper';
