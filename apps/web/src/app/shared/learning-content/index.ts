/**
 * «التعلّم» content kit (L-W1): the SPA renderer of LrnDoc documents — staff previews, the portal, the print pages.
 * No TipTap, no MathLive (those are shared/learning-editor/**, staff-only; learning-bundle.spec.ts pins it); KaTeX
 * loads lazily with the first formula.
 */
export { LrnContent } from './lrn-content';
export { LrnContentHost } from './lrn-content-host';
export { LrnMathDirective } from './lrn-math.directive';
export { loadKatex, ensureKatexStylesheet, type KatexApi } from './katex-loader';
export { LrnEmbedView } from './lrn-embed';
export { LRN_LINK_REL, safeHref, orderedMarks, imageSources, blockDir, blockAlign } from './lrn-render';
export { LrnDiagramView, LrnMoleculeView } from './lrn-diagram';
export { LRN_SVG_PATH_RE, lrnDiagramMediaKey, diagramSources, moleculeSource, LRN_CALLOUT_LABELS, LRN_CALLOUT_ICONS, calloutTone } from './lrn-render';
