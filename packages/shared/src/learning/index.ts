/**
 * «التعلّم», the native LMS (Phase 9; docs/PHASE9-LMS-PLAN.md; docs/CONTRACTS.md «Phase 9 — step 0»). Step 0's contract:
 * every work package builds against these files and never changes them (palettes.ts' entries are W1's); a needed change
 * goes to the lead. The namespace is `learning` / `lrn_*` / «التعلّم»: `lms` stays the external LMS integration (lms.ts).
 */
export * from './perms.js';
export * from './availability.js';
export * from './content.js';
export * from './embed.js';
export * from './diagram.js';
export * from './katex-options.js';
export * from './palettes.js';
export * from './media.js';
export * from './playback.js';
export * from './seams.js';
export * from './worker-protocol.js';
export * from './quiz.js';
export * from './errors.js';
export * from './forbidden.js';
export * from './dto.js';
export * from './routes.js';
export * from './testids.js';
export * from './quiz2-testids.js';
