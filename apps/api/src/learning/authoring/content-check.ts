/**
 * The server's content check of «التعلّم» documents (L-A3; docs/PHASE9-LMS-PLAN.md §7.2–§7.3, §11.2; @ecms/shared
 * learning/content.ts). The editor is not a security boundary — this is:
 *   1. checkLrnDoc: the STRICT zod schema (an unknown node, attribute or mark is an error, never dropped) and the limits
 *      of the document's kind (bytes, depth, nodes, text, images);
 *   2. every formula parsed with KaTeX 0.19.0 + mhchem under §7.4's options with `throwOnError: true` and a `trust`
 *      callback that REFUSES every untrusted command (\href, \url, \includegraphics, \htmlClass …: KaTeX would only
 *      render them as red text; the check names them) → `latex_invalid` with the formula's path and KaTeX's message;
 *      `freshMacros()` per formula, so a `\gdef` never reaches the next one, and `maxExpand` stops expansion loops;
 *   3. every image `mediaId` resolved to a LIVE image of THIS center (`lrn_media` kind image, ready, not deleted) →
 *      `media_unknown` with the image node's path.
 *   Phase 9b (the opt-in nodes, content.ts LRN_DOC_OPTIONAL_NODES): the server accepts LRN_DOC_NODES_ON — each named by
 *   the group that ships its editor AND both renderers (quiz2: blank, in a cloze's stem only; depth: callout, diagram,
 *   molecule; never in a learner's essay, no callout in a choice). A molecule's `mediaId` must be a live SVG of this center (its server-rendered structure)
 *   and an image's a live picture that is NOT one; a diagram's `{diagramId, version}` a version of this center whose SVG
 *   is live (doc-diagrams.ts liveDiagramVersions) → `media_unknown` with the node's path otherwise.
 * Security review #10 — the AUTHOR's scope (scope.ts canReference): a teacher-limited writer's documents reference only
 * images, molecule drawings and diagrams of their own teacher or of the center (no owner); another teacher's answers
 * `media_unknown` with the same message as an id that does not exist (no oracle). The scope defaults to the staff user
 * writing now (writerScope); the publish checks (storedContentOk) pass none: they ask whether the files still exist.
 * Writers call assertContent(): 422 learn_latex_invalid {path, message} when only formulas fail, else 422
 * learn_content_invalid {issues} (paths prefixed with the field: `description.content.2…`). POST
 * LEARNING_PATHS.contentCheck answers checkContent()'s issues as they are (LrnContentCheckResponse).
 */
import katex from 'katex';
import 'katex/contrib/mhchem';
import { sql } from 'drizzle-orm';
import {
  chemLatex, checkLrnDoc, lrnDocDiagrams, lrnDocFormulas, lrnKatexOptions, type LrnContentIssue, type LrnDoc, type LrnDocKind, type LrnDocOptionalNode,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { pgArray } from '../../modules/billing/sql.js';
import { lrnDiagramMediaKey, liveDiagramVersions } from '../diagrams/doc-diagrams.js';
import { LRN_SVG_MIME } from '../diagrams/svg-media.js';
import { learnError } from '../learning-http.js';
import { liveImageIds } from '../media/doc-media.js';
import { writerScope, type AuthorScope } from './scope.js';

export type ContentCheck = { ok: true; doc: LrnDoc } | { ok: false; issues: LrnContentIssue[] };

const MESSAGE_MAX = 300;

/** KaTeX's verdict on one formula: null = it parses (and uses no untrusted command), else the message. */
export function katexProblem(source: string, kind: 'math' | 'chem', display: boolean): string | null {
  const untrusted: string[] = [];
  try {
    katex.renderToString(kind === 'chem' ? chemLatex(source) : source, {
      ...lrnKatexOptions(display),
      throwOnError: true,
      trust: (c: { command: string }) => {
        untrusted.push(c.command);
        return false;
      },
    });
  } catch (e) {
    return (e instanceof Error ? e.message : String(e)).slice(0, MESSAGE_MAX);
  }
  return untrusted.length ? `untrusted command ${untrusted[0]}`.slice(0, MESSAGE_MAX) : null;
}

/** The formulas of a (schema-valid) document that KaTeX refuses. */
export function formulaIssues(doc: LrnDoc): LrnContentIssue[] {
  const out: LrnContentIssue[] = [];
  for (const f of lrnDocFormulas(doc)) {
    const message = katexProblem(f.source, f.kind, f.display);
    if (message) out.push({ path: f.path, code: 'latex_invalid', message });
  }
  return out;
}

/** Every image node of a document with its path (the media resolution names the node). */
export function imageNodes(doc: LrnDoc): { path: string; mediaId: number }[] {
  const out: { path: string; mediaId: number }[] = [];
  const walk = (n: { type: string; attrs?: { mediaId?: number }; content?: unknown[] }, path: string): void => {
    if (n.type === 'image' && typeof n.attrs?.mediaId === 'number') out.push({ path, mediaId: n.attrs.mediaId });
    (n.content as typeof n[] | undefined)?.forEach((c, i) => walk(c, path ? `${path}.content.${i}` : `content.${i}`));
  };
  walk(doc as unknown as { type: string; content?: unknown[] }, '');
  return out;
}

/**
 * The opt-in nodes this server accepts (content.ts LRN_DOC_OPTIONAL_NODES), one line per group that ships a node's editor
 * and both renderers — without them checkLrnDoc is P1's schema byte for byte (Phase 9b; checkLrnDoc keeps `blank` to a
 * question's stem by itself).
 */
export const LRN_DOC_NODES_ON: readonly LrnDocOptionalNode[] = [
  'blank', // L-T (quiz2): a cloze question's blanks (the question service allows them in a cloze's stem only)
  'callout', 'diagram', 'molecule', // depth (Phase 9b: L-D + the callout)
];

/** The opt-in nodes of a document kind: none in a learner's essay (text, math, chemistry), no callout in a choice. */
export function lrnDocNodesFor(kind: LrnDocKind): LrnDocOptionalNode[] {
  if (kind === 'essay') return [];
  return LRN_DOC_NODES_ON.filter((n) => kind !== 'choice' || n !== 'callout');
}

/** Every molecule node of a document with its path (its SVG is resolved like an image). */
export function moleculeNodes(doc: LrnDoc): { path: string; mediaId: number }[] {
  const out: { path: string; mediaId: number }[] = [];
  const walk = (n: { type: string; attrs?: { mediaId?: number }; content?: unknown[] }, path: string): void => {
    if (n.type === 'molecule' && typeof n.attrs?.mediaId === 'number') out.push({ path, mediaId: n.attrs.mediaId });
    (n.content as typeof n[] | undefined)?.forEach((c, i) => walk(c, path ? `${path}.content.${i}` : `content.${i}`));
  };
  walk(doc as unknown as { type: string; content?: unknown[] }, '');
  return out;
}

/** Every diagram node of a document with its path. */
function diagramNodes(doc: LrnDoc): { path: string; diagramId: number; version: number }[] {
  const out: { path: string; diagramId: number; version: number }[] = [];
  const walk = (n: { type: string; attrs?: { diagramId?: number; version?: number }; content?: unknown[] }, path: string): void => {
    if (n.type === 'diagram' && typeof n.attrs?.diagramId === 'number' && typeof n.attrs.version === 'number') out.push({ path, diagramId: n.attrs.diagramId, version: n.attrs.version });
    (n.content as typeof n[] | undefined)?.forEach((c, i) => walk(c, path ? `${path}.content.${i}` : `content.${i}`));
  };
  walk(doc as unknown as { type: string; content?: unknown[] }, '');
  return out;
}

/** The SVG images among `ids` (molecules' and diagrams' drawings: never a lesson picture). */
async function svgIds(conn: TenantConn, ids: readonly number[]): Promise<Set<number>> {
  const list = [...new Set(ids)].filter((n) => Number.isInteger(n) && n > 0 && n < 2 ** 31);
  if (!list.length) return new Set();
  const r = await conn.execute(sql`select id from lrn_media where id = any(${pgArray(list)}::int[]) and mime = ${LRN_SVG_MIME}`);
  return new Set((r.rows as { id: number }[]).map((x) => Number(x.id)));
}

/**
 * The full check of one document of `kind` (schema + limits, KaTeX, media of this center that `scope` may reference —
 * by default the staff user writing now; null = any).
 */
export async function checkContent(conn: TenantConn, input: unknown, kind: LrnDocKind, scope: AuthorScope | null = writerScope()): Promise<ContentCheck> {
  const shape = checkLrnDoc(input, kind, { nodes: lrnDocNodesFor(kind) });
  if (!shape.ok) return shape;
  const issues = formulaIssues(shape.doc);
  const images = imageNodes(shape.doc);
  const molecules = moleculeNodes(shape.doc);
  if (images.length || molecules.length) {
    const ids = [...images, ...molecules].map((i) => i.mediaId);
    const [live, svg] = await Promise.all([liveImageIds(conn, ids, scope), svgIds(conn, ids)]);
    for (const i of images) if (!live.has(i.mediaId) || svg.has(i.mediaId)) issues.push({ path: i.path, code: 'media_unknown', message: `image ${i.mediaId} is not a live image of this center` });
    for (const m of molecules) if (!live.has(m.mediaId) || !svg.has(m.mediaId)) issues.push({ path: m.path, code: 'media_unknown', message: `molecule drawing ${m.mediaId} is not a live structure of this center` });
  }
  const diagrams = diagramNodes(shape.doc);
  if (diagrams.length) {
    const live = await liveDiagramVersions(conn, lrnDocDiagrams(shape.doc), scope);
    for (const d of diagrams) {
      if (!live.has(lrnDiagramMediaKey(d.diagramId, d.version))) issues.push({ path: d.path, code: 'media_unknown', message: `diagram ${d.diagramId} version ${d.version} is not a diagram of this center` });
    }
  }
  return issues.length ? { ok: false, issues } : { ok: true, doc: shape.doc };
}

const prefixed = (field: string, issues: LrnContentIssue[]): LrnContentIssue[] =>
  issues.map((i) => ({ ...i, path: i.path ? `${field}.${i.path}` : field }));

/**
 * A document a writer stores (null / undefined pass through as null): the checked document, else 422 —
 * learn_latex_invalid {path, message} when every issue is a formula's, learn_content_invalid {issues} otherwise.
 */
export async function assertContent(conn: TenantConn, input: unknown, kind: LrnDocKind, field: string): Promise<LrnDoc | null> {
  if (input === null || input === undefined) return null;
  const r = await checkContent(conn, input, kind);
  if (r.ok) return r.doc;
  const issues = prefixed(field, r.issues);
  if (issues.every((i) => i.code === 'latex_invalid')) throw learnError('learn_latex_invalid', { path: issues[0]!.path, message: issues[0]!.message, issues });
  throw learnError('learn_content_invalid', { issues });
}

/** Several documents of one write (a question's stem, choices, explanation): every issue at once, then the same 422s. */
export async function assertContents(conn: TenantConn, docs: readonly { field: string; doc: unknown; kind: LrnDocKind; optional?: boolean }[]): Promise<(LrnDoc | null)[]> {
  const out: (LrnDoc | null)[] = [];
  const issues: LrnContentIssue[] = [];
  for (const d of docs) {
    if ((d.doc === null || d.doc === undefined) && d.optional) {
      out.push(null);
      continue;
    }
    const r = await checkContent(conn, d.doc, d.kind);
    if (r.ok) out.push(r.doc);
    else {
      out.push(null);
      issues.push(...prefixed(d.field, r.issues));
    }
  }
  if (!issues.length) return out;
  if (issues.every((i) => i.code === 'latex_invalid')) throw learnError('learn_latex_invalid', { path: issues[0]!.path, message: issues[0]!.message, issues });
  throw learnError('learn_content_invalid', { issues });
}

/** Is a stored document still valid (the publish checks: an image deleted since the save; no author restriction)? */
export async function storedContentOk(conn: TenantConn, doc: LrnDoc | null, kind: LrnDocKind): Promise<boolean> {
  if (!doc) return true;
  return (await checkContent(conn, doc, kind, null)).ok;
}

/** For tests: KaTeX itself is loaded with mhchem (the `\ce` macro exists). */
export const katexHasMhchem = (): boolean => katexProblem('2H2 + O2 -> 2H2O', 'chem', false) === null;

