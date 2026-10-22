/**
 * «التعلّم» content documents (Phase 9 step 0, p9-0; docs/PHASE9-LMS-PLAN.md §7.2–§7.3, D7). Every rich text of the
 * native LMS — a course description, a text lesson's body, a video lesson's notes, a question's stem, choices and
 * explanation, a quiz's instructions — is ONE versioned ProseMirror-JSON document validated here, never HTML or Markdown.
 *
 * - STRICT: an unknown node type, an unknown attribute or an unknown mark is an ERROR on the server (never dropped
 *   silently). The editor (W1, shared/learning-editor) drops them on paste and maps TipTap's JSON to this shape
 *   (`toLrnDoc()` / `fromLrnDoc()`, W1's): TipTap writes `dir: 'auto'` on every node and `textAlign: null`, table cells
 *   carry `colspan` / `rowspan` / `colwidth` — the mapper keeps `dir` on paragraphs and headings only (omitted = auto),
 *   renames `textAlign` → `align` (TextAlign configured with alignments start / center / end) and drops the defaults.
 * - ProseMirror node types are either inline or block, so chemistry is two node types: `chem` (inline) and `chemBlock`
 *   (a centred block); math is `inlineMath` / `blockMath`. Formulas are LTR islands (renderers wrap them in
 *   `dir="ltr"` + `unicode-bidi: isolate`).
 * - P2 adds `callout`, P3 `diagram`, `molecule` and the inline `blank` (cloze) — additively, under the same
 *   `schemaVersion: 1` (an older document stays valid). Phase 9b step 0 (p9b-0) defines them here (types + zod), but
 *   they are OPT-IN: `LrnDocSchema` and `checkLrnDoc(doc, kind)` without options stay the P1 schema byte for byte (an
 *   optional node is a `schema` issue there, as before). A surface accepts one only once its editor and BOTH renderers
 *   (the SPA's shared/learning-content, the site's site-kit/learning-render.ts) draw it: the API's content check passes
 *   `{nodes: LRN_DOC_NODES_ON}`-style lists of its own (the group that ships the node adds it). `blank` is accepted in a
 *   question's stem only (a cloze), whatever the options say.
 * - THE SCHEMA-VERSION RULE: an additive node never bumps `schemaVersion` — every renderer draws an unknown node as
 *   NOTHING (the site's `default: EMPTY`, the SPA's @switch without a default, docText's `''`), so a rollback past the
 *   release that introduced a node hides it instead of failing. `schemaVersion: 2` is kept for a change an older
 *   renderer would draw WRONGLY (a changed meaning of an existing node or attribute); none is planned.
 * - What the server adds on top of this file (A3's content check, `POST LEARNING_PATHS.contentCheck`): every `latex` /
 *   `ce` parsed with KaTeX (`throwOnError: true` in the check only → `latex_invalid`), every image `mediaId` resolved to
 *   a live `lrn_media` image of this center (`media_unknown`).
 * Plain TS + zod: the API and the lazy learning chunks import it; the staff app's initial bundle never does.
 */
import { z } from 'zod';

export const LRN_DOC_SCHEMA_VERSION = 1 as const;

/** The limits of §7.2 (bytes = UTF-8 bytes of JSON.stringify(doc)). */
export const LRN_DOC_LIMITS = {
  bytes: {
    /** a text lesson's body, a video lesson's notes */
    lessonBody: 64 * 1024,
    /** a course description */
    description: 32 * 1024,
    /** a question's stem */
    stem: 32 * 1024,
    /** a question's explanation */
    explanation: 32 * 1024,
    /** a quiz's instructions */
    instructions: 32 * 1024,
    /** one choice of a question */
    choice: 8 * 1024,
    /** a free-preview lesson body inside the public site payload (§9.3) */
    preview: 8 * 1024,
    /** a learner's essay answer (P3; QUIZ_LIMITS.essayMaxBytes): text, math and chemistry only (lrnEssayDocOk) */
    essay: 12 * 1024,
  },
  maxDepth: 8,
  maxNodes: 2000,
  maxTextChars: 20_000,
  latexMax: 2000,
  ceMax: 500,
  maxImages: 20,
  altMax: 200,
  captionMax: 200,
  linkMax: 500,
  /** an ordered list's start */
  listStartMax: 9999,
  /** rows × cells of one table */
  tableRowsMax: 50,
  tableCellsMax: 12,
  /** P3: a molecule's SMILES; diagrams and molecules per document (each counts as an image too) */
  smilesMax: 1000,
  maxBlanks: 20,
} as const;

/** Which limit set applies (LRN_DOC_LIMITS.bytes). */
export type LrnDocKind = keyof typeof LRN_DOC_LIMITS.bytes;

/* ------------------------------------------------------------------ the node types (TS) */

export type LrnDir = 'auto' | 'rtl' | 'ltr';
export type LrnAlign = 'start' | 'center' | 'end';
export type LrnImageWidth = 'auto' | 25 | 50 | 75 | 100;

export type LrnMark =
  | { type: 'bold' } | { type: 'italic' } | { type: 'underline' } | { type: 'subscript' } | { type: 'superscript' }
  /** https only, ≤ 500 characters; rendered with rel="noopener noreferrer nofollow ugc" target="_blank" */
  | { type: 'link'; attrs: { href: string } };

export interface LrnText { type: 'text'; text: string; marks?: LrnMark[] }
export interface LrnHardBreak { type: 'hardBreak' }
export interface LrnInlineMath { type: 'inlineMath'; attrs: { latex: string } }
/** mhchem `\ce{…}` source WITHOUT the `\ce{}` wrapper: `2H2 + O2 -> 2H2O` */
export interface LrnChem { type: 'chem'; attrs: { ce: string } }
/** P3 (L-T, cloze): a blank to fill in a question's STEM only; its key is the version's `answer.blanks[id]`. */
export interface LrnBlank { type: 'blank'; attrs: { id: string; size?: 'short' | 'medium' | 'long' } }
export type LrnInline = LrnText | LrnHardBreak | LrnInlineMath | LrnChem | LrnBlank;

export interface LrnParagraph { type: 'paragraph'; attrs?: { dir?: LrnDir; align?: LrnAlign }; content?: LrnInline[] }
export interface LrnHeading { type: 'heading'; attrs: { level: 2 | 3 | 4; dir?: LrnDir; align?: LrnAlign }; content?: LrnInline[] }
export interface LrnListItem { type: 'listItem'; content: LrnBlock[] }
export interface LrnBulletList { type: 'bulletList'; content: LrnListItem[] }
export interface LrnOrderedList { type: 'orderedList'; attrs?: { start?: number }; content: LrnListItem[] }
export interface LrnBlockquote { type: 'blockquote'; content: LrnBlock[] }
export interface LrnHorizontalRule { type: 'horizontalRule' }
/** v1: no merged cells; a cell holds paragraphs only */
export interface LrnTableCell { type: 'tableCell' | 'tableHeader'; content: LrnParagraph[] }
export interface LrnTableRow { type: 'tableRow'; content: LrnTableCell[] }
export interface LrnTable { type: 'table'; content: LrnTableRow[] }
export interface LrnBlockMath { type: 'blockMath'; attrs: { latex: string } }
export interface LrnChemBlock { type: 'chemBlock'; attrs: { ce: string } }
/**
 * A lesson / question image: `mediaId` = an `lrn_media` row of kind `image` of this center (the renderer resolves its
 * public `/files/t<id>/lrn/…` variants). `alt` is REQUIRED (accessibility; screen readers in quizzes).
 */
export interface LrnImage { type: 'image'; attrs: { mediaId: number; alt: string; width: LrnImageWidth; caption?: string } }

/** P2: «ملاحظة» / «نصيحة» / «تنبيه» around ordinary blocks (no callout inside a callout). */
export interface LrnCallout { type: 'callout'; attrs: { tone: 'note' | 'tip' | 'warning' }; content: LrnBlock[] }
/**
 * P3 (L-D): an annotated diagram — `diagramId` + its immutable `version` (lrn_diagram_versions; diagram.ts's spec); the
 * renderers show the version's server-rendered SVG as an `<img>` (never inline SVG), `alt` required.
 */
export interface LrnDiagramNode { type: 'diagram'; attrs: { diagramId: number; version: number; alt: string; width: LrnImageWidth } }
/**
 * P3 (L-D): a chemical structure — its SMILES and `mediaId` = the SVG OpenChemLib rendered on the server (an
 * `lrn_media` image, mime image/svg+xml), shown as an `<img>`; `alt` required.
 */
export interface LrnMoleculeNode { type: 'molecule'; attrs: { smiles: string; mediaId: number; alt: string; width: LrnImageWidth } }

export type LrnBlock =
  | LrnParagraph | LrnHeading | LrnBulletList | LrnOrderedList | LrnBlockquote | LrnHorizontalRule | LrnTable
  | LrnBlockMath | LrnChemBlock | LrnImage | LrnCallout | LrnDiagramNode | LrnMoleculeNode;

/** The opt-in nodes (checkLrnDoc's `nodes`): none is accepted unless named. */
export const LRN_DOC_OPTIONAL_NODES = ['callout', 'diagram', 'molecule', 'blank'] as const;
export type LrnDocOptionalNode = (typeof LRN_DOC_OPTIONAL_NODES)[number];

/** The stored document. */
export interface LrnDoc { type: 'doc'; schemaVersion: typeof LRN_DOC_SCHEMA_VERSION; content: LrnBlock[] }

/* ------------------------------------------------------------------ the zod schema (strict) */

const latex = z.string().min(1).max(LRN_DOC_LIMITS.latexMax);
const ce = z.string().min(1).max(LRN_DOC_LIMITS.ceMax);
const dir = z.enum(['auto', 'rtl', 'ltr']);
const align = z.enum(['start', 'center', 'end']);
/** https only (no credentials in the URL, no other scheme) */
export const LRN_LINK_RE = /^https:\/\/[^\s/?#@]+(?:[/?#][^\s]*)?$/;

const markSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('bold') }),
  z.strictObject({ type: z.literal('italic') }),
  z.strictObject({ type: z.literal('underline') }),
  z.strictObject({ type: z.literal('subscript') }),
  z.strictObject({ type: z.literal('superscript') }),
  z.strictObject({ type: z.literal('link'), attrs: z.strictObject({ href: z.string().max(LRN_DOC_LIMITS.linkMax).regex(LRN_LINK_RE) }) }),
]);

const imageWidth = z.union([z.literal('auto'), z.literal(25), z.literal(50), z.literal(75), z.literal(100)]);
const alt = z.string().trim().min(1).max(LRN_DOC_LIMITS.altMax);

/** The document schema with the given optional nodes (P1 = none). Built once per set (docSchemaFor's cache). */
function buildDocSchema(opt: ReadonlySet<LrnDocOptionalNode>): z.ZodType<LrnDoc> {
  const inlineSchema = z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('text'), text: z.string().min(1), marks: z.array(markSchema).max(6).optional() }),
    z.strictObject({ type: z.literal('hardBreak') }),
    z.strictObject({ type: z.literal('inlineMath'), attrs: z.strictObject({ latex }) }),
    z.strictObject({ type: z.literal('chem'), attrs: z.strictObject({ ce }) }),
    ...(opt.has('blank') ? [z.strictObject({
      type: z.literal('blank'),
      attrs: z.strictObject({ id: z.string().regex(/^b(?:[1-9]|1[0-9]|20)$/), size: z.enum(['short', 'medium', 'long']).optional() }),
    })] : []),
  ]);

  const paragraphSchema = z.strictObject({
    type: z.literal('paragraph'),
    attrs: z.strictObject({ dir: dir.optional(), align: align.optional() }).optional(),
    content: z.array(inlineSchema).optional(),
  });

  const blockList = (inCallout: boolean): z.ZodType<LrnBlock> => z.lazy(() => z.discriminatedUnion('type', [
    paragraphSchema,
    z.strictObject({
      type: z.literal('heading'),
      attrs: z.strictObject({ level: z.union([z.literal(2), z.literal(3), z.literal(4)]), dir: dir.optional(), align: align.optional() }),
      content: z.array(inlineSchema).optional(),
    }),
    z.strictObject({ type: z.literal('bulletList'), content: z.array(listItem(inCallout)).min(1) }),
    z.strictObject({
      type: z.literal('orderedList'),
      attrs: z.strictObject({ start: z.number().int().min(1).max(LRN_DOC_LIMITS.listStartMax).optional() }).optional(),
      content: z.array(listItem(inCallout)).min(1),
    }),
    z.strictObject({ type: z.literal('blockquote'), content: z.array(blocks(inCallout)).min(1) }),
    z.strictObject({ type: z.literal('horizontalRule') }),
    z.strictObject({
      type: z.literal('table'),
      content: z.array(z.strictObject({
        type: z.literal('tableRow'),
        content: z.array(z.strictObject({ type: z.enum(['tableCell', 'tableHeader']), content: z.array(paragraphSchema).min(1) }))
          .min(1).max(LRN_DOC_LIMITS.tableCellsMax),
      })).min(1).max(LRN_DOC_LIMITS.tableRowsMax),
    }),
    z.strictObject({ type: z.literal('blockMath'), attrs: z.strictObject({ latex }) }),
    z.strictObject({ type: z.literal('chemBlock'), attrs: z.strictObject({ ce }) }),
    z.strictObject({
      type: z.literal('image'),
      attrs: z.strictObject({
        mediaId: z.number().int().positive(),
        alt,
        width: imageWidth,
        caption: z.string().max(LRN_DOC_LIMITS.captionMax).optional(),
      }),
    }),
    ...(opt.has('callout') && !inCallout ? [z.strictObject({
      type: z.literal('callout'),
      attrs: z.strictObject({ tone: z.enum(['note', 'tip', 'warning']) }),
      content: z.array(blocks(true)).min(1),
    })] : []),
    ...(opt.has('diagram') ? [z.strictObject({
      type: z.literal('diagram'),
      attrs: z.strictObject({ diagramId: z.number().int().positive(), version: z.number().int().positive(), alt, width: imageWidth }),
    })] : []),
    ...(opt.has('molecule') ? [z.strictObject({
      type: z.literal('molecule'),
      attrs: z.strictObject({ smiles: z.string().min(1).max(LRN_DOC_LIMITS.smilesMax).regex(/^[A-Za-z0-9@+\-[\]()\\/%=#$:.*~]+$/), mediaId: z.number().int().positive(), alt, width: imageWidth }),
    })] : []),
  ]) as unknown as z.ZodType<LrnBlock>);

  const memo = new Map<boolean, z.ZodType<LrnBlock>>();
  const blocks = (inCallout: boolean): z.ZodType<LrnBlock> => {
    let b = memo.get(inCallout);
    if (!b) {
      b = blockList(inCallout);
      memo.set(inCallout, b);
    }
    return b;
  };
  const listItem = (inCallout: boolean): z.ZodType<LrnListItem> =>
    z.lazy(() => z.strictObject({ type: z.literal('listItem'), content: z.array(blocks(inCallout)).min(1) })) as unknown as z.ZodType<LrnListItem>;

  return z.strictObject({
    type: z.literal('doc'),
    schemaVersion: z.literal(LRN_DOC_SCHEMA_VERSION),
    content: z.array(blocks(false)),
  }) as unknown as z.ZodType<LrnDoc>;
}

const schemaCache = new Map<string, z.ZodType<LrnDoc>>();
/** The schema accepting exactly these optional nodes (in any order; cached). */
export function lrnDocSchemaFor(nodes: readonly LrnDocOptionalNode[] = []): z.ZodType<LrnDoc> {
  const key = LRN_DOC_OPTIONAL_NODES.filter((n) => nodes.includes(n)).join(',');
  let sc = schemaCache.get(key);
  if (!sc) {
    sc = buildDocSchema(new Set(key ? (key.split(',') as LrnDocOptionalNode[]) : []));
    schemaCache.set(key, sc);
  }
  return sc;
}

/** The document schema (strict; the limits beyond its shape are checkLrnDoc's) — P1's: no optional node. */
export const LrnDocSchema: z.ZodType<LrnDoc> = lrnDocSchemaFor([]);

/* ------------------------------------------------------------------ limits beyond the shape, and the issues */

/** Why a document is refused (LrnContentIssue.code). `latex_invalid` and `media_unknown` are the server's (A3). */
export const LRN_DOC_ISSUE_CODES = [
  'schema', 'too_large', 'too_deep', 'too_many_nodes', 'too_much_text', 'too_many_images', 'latex_invalid', 'media_unknown',
] as const;
export type LrnDocIssueCode = (typeof LRN_DOC_ISSUE_CODES)[number];

/** One problem of a document: `path` = a JSON path in the document (`content.3.content.0.attrs.latex`). */
export interface LrnContentIssue {
  path: string;
  code: LrnDocIssueCode;
  /** zod's message / KaTeX's message (escaped by every renderer), English, for the editor's tooltip */
  message: string;
}

export type LrnDocCheck = { ok: true; doc: LrnDoc } | { ok: false; issues: LrnContentIssue[] };

const utf8Bytes = (s: string): number => {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; } else n += 3;
  }
  return n;
};

/**
 * Validate a document of the given kind: the strict schema, then the size, depth, node, text and image limits. Pure and
 * synchronous (no KaTeX, no DB): the API's content check adds the KaTeX parse and the media resolution.
 */
export interface LrnDocCheckOptions {
  /**
   * the optional nodes this surface draws (P2 / P3; none = P1). `blank` counts only for kind `stem` (a cloze's stem);
   * elsewhere it stays refused.
   */
  nodes?: readonly LrnDocOptionalNode[];
}

export function checkLrnDoc(input: unknown, kind: LrnDocKind, opts: LrnDocCheckOptions = {}): LrnDocCheck {
  const raw = JSON.stringify(input ?? null);
  if (utf8Bytes(raw) > LRN_DOC_LIMITS.bytes[kind]) {
    return { ok: false, issues: [{ path: '', code: 'too_large', message: `document over ${LRN_DOC_LIMITS.bytes[kind]} bytes` }] };
  }
  const allowed = (opts.nodes ?? []).filter((n) => n !== 'blank' || kind === 'stem');
  const parsed = (allowed.length ? lrnDocSchemaFor(allowed) : LrnDocSchema).safeParse(input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.join('.'), code: 'schema' as const, message: i.message })) };
  }
  const issues: LrnContentIssue[] = [];
  let nodes = 0;
  let text = 0;
  let images = 0;
  let blanks = 0;
  const walk = (n: { type: string; content?: unknown[]; text?: string }, depth: number, path: string): void => {
    nodes++;
    if (depth > LRN_DOC_LIMITS.maxDepth && !issues.some((x) => x.code === 'too_deep')) issues.push({ path, code: 'too_deep', message: `deeper than ${LRN_DOC_LIMITS.maxDepth}` });
    if (n.type === 'text') text += n.text?.length ?? 0;
    if (n.type === 'image' || n.type === 'diagram' || n.type === 'molecule') images++;
    if (n.type === 'blank') blanks++;
    (n.content as { type: string }[] | undefined)?.forEach((c, i) => walk(c, depth + 1, path ? `${path}.content.${i}` : `content.${i}`));
  };
  walk(parsed.data as unknown as { type: string; content?: unknown[] }, 0, '');
  if (nodes > LRN_DOC_LIMITS.maxNodes) issues.push({ path: '', code: 'too_many_nodes', message: `more than ${LRN_DOC_LIMITS.maxNodes} nodes` });
  if (text > LRN_DOC_LIMITS.maxTextChars) issues.push({ path: '', code: 'too_much_text', message: `more than ${LRN_DOC_LIMITS.maxTextChars} characters` });
  if (images > LRN_DOC_LIMITS.maxImages) issues.push({ path: '', code: 'too_many_images', message: `more than ${LRN_DOC_LIMITS.maxImages} images` });
  if (blanks > LRN_DOC_LIMITS.maxBlanks) issues.push({ path: '', code: 'too_many_nodes', message: `more than ${LRN_DOC_LIMITS.maxBlanks} blanks` });
  return issues.length ? { ok: false, issues } : { ok: true, doc: parsed.data };
}

/** A new, empty document (one empty paragraph: what the editor starts with). */
export function emptyLrnDoc(): LrnDoc {
  return { type: 'doc', schemaVersion: LRN_DOC_SCHEMA_VERSION, content: [{ type: 'paragraph' }] };
}

/** Is the document empty (no text, no formula, no image)? */
export function isEmptyLrnDoc(doc: LrnDoc | null | undefined): boolean {
  return !doc || docText(doc).trim() === '' && !lrnDocMediaIds(doc).length;
}

/**
 * Every image `mediaId` of a document — images and (P3) molecules' SVGs — in order, without duplicates (the server
 * resolves them; the renderers look them up). Diagrams are resolved by their (diagramId, version): lrnDocDiagrams.
 */
export function lrnDocMediaIds(doc: LrnDoc): number[] {
  const out: number[] = [];
  const walk = (n: { type: string; attrs?: { mediaId?: number }; content?: unknown[] }): void => {
    if ((n.type === 'image' || n.type === 'molecule') && n.attrs?.mediaId && !out.includes(n.attrs.mediaId)) out.push(n.attrs.mediaId);
    (n.content as typeof n[] | undefined)?.forEach(walk);
  };
  walk(doc as unknown as { type: string; content?: unknown[] });
  return out;
}

/**
 * The public variants of every image a DTO's documents reference, keyed by `mediaId`. A document stores only the id and
 * the public file is content-addressed (`/files/t<id>/lrn/<aa>/<sha>-<w>.webp`), so every DTO that carries documents
 * carries this map too (as `docMedia`): the producer fills it from `lrn_media` for `lrnDocsMediaIds()` of its documents (live images of
 * this center only); a renderer shows an id missing from it as its alt text.
 */
export type LrnDocMedia = Record<number, { w: number; path: string }[]>;

/** Every image `mediaId` of several documents (null / undefined skipped), without duplicates: what a DTO's `media` covers. */
export function lrnDocsMediaIds(docs: readonly (LrnDoc | null | undefined)[]): number[] {
  const out: number[] = [];
  for (const d of docs) if (d) for (const id of lrnDocMediaIds(d)) if (!out.includes(id)) out.push(id);
  return out;
}

/** Every diagram a document shows (P3; L-D's resolver checks each is a live version of this center's diagram). */
export function lrnDocDiagrams(doc: LrnDoc): { diagramId: number; version: number }[] {
  const out: { diagramId: number; version: number }[] = [];
  const walk = (n: { type: string; attrs?: { diagramId?: number; version?: number }; content?: unknown[] }): void => {
    if (n.type === 'diagram' && n.attrs?.diagramId && n.attrs.version && !out.some((d) => d.diagramId === n.attrs!.diagramId && d.version === n.attrs!.version)) {
      out.push({ diagramId: n.attrs.diagramId, version: n.attrs.version });
    }
    (n.content as typeof n[] | undefined)?.forEach(walk);
  };
  walk(doc as unknown as { type: string; content?: unknown[] });
  return out;
}

/** The blank ids of a cloze stem, in order (P3; the key's `answer.blanks` must name exactly these). */
export function lrnDocBlanks(doc: LrnDoc): string[] {
  const out: string[] = [];
  const walk = (n: { type: string; attrs?: { id?: string }; content?: unknown[] }): void => {
    if (n.type === 'blank' && n.attrs?.id && !out.includes(n.attrs.id)) out.push(n.attrs.id);
    (n.content as typeof n[] | undefined)?.forEach(walk);
  };
  walk(doc as unknown as { type: string; content?: unknown[] });
  return out;
}

/** Every formula of a document with its path (A3's KaTeX check; `display` = a block formula). */
export function lrnDocFormulas(doc: LrnDoc): { path: string; kind: 'math' | 'chem'; source: string; display: boolean }[] {
  const out: { path: string; kind: 'math' | 'chem'; source: string; display: boolean }[] = [];
  const walk = (n: { type: string; attrs?: { latex?: string; ce?: string }; content?: unknown[] }, path: string): void => {
    if (n.type === 'inlineMath' || n.type === 'blockMath') out.push({ path: `${path}.attrs.latex`, kind: 'math', source: n.attrs!.latex!, display: n.type === 'blockMath' });
    if (n.type === 'chem' || n.type === 'chemBlock') out.push({ path: `${path}.attrs.ce`, kind: 'chem', source: n.attrs!.ce!, display: n.type === 'chemBlock' });
    (n.content as typeof n[] | undefined)?.forEach((c, i) => walk(c, path ? `${path}.content.${i}` : `content.${i}`));
  };
  walk(doc as unknown as { type: string; content?: unknown[] }, '');
  return out;
}

/**
 * The plain text of a document (WhatsApp, notifications, search, the bank's previews): blocks on their own lines,
 * formulas as their LaTeX source between `$…$` (block `$$…$$`), chemistry as `\ce{…}`, images as `[alt]`, table cells
 * separated by ` | `. Never HTML.
 */
export function docText(doc: LrnDoc | null | undefined): string {
  if (!doc) return '';
  const inline = (c: LrnInline[] | undefined): string => (c ?? []).map((n) => {
    switch (n.type) {
      case 'text': return n.text;
      case 'hardBreak': return '\n';
      case 'inlineMath': return `$${n.attrs.latex}$`;
      case 'chem': return `\\ce{${n.attrs.ce}}`;
      case 'blank': return '____';
      default: return '';
    }
  }).join('');
  const block = (b: LrnBlock): string => {
    switch (b.type) {
      case 'paragraph': case 'heading': return inline(b.content);
      case 'bulletList': case 'orderedList': return b.content.map((li) => li.content.map(block).join('\n')).join('\n');
      case 'blockquote': return b.content.map(block).join('\n');
      case 'horizontalRule': return '';
      case 'table': return b.content.map((r) => r.content.map((cell) => cell.content.map(block).join(' ')).join(' | ')).join('\n');
      case 'blockMath': return `$$${b.attrs.latex}$$`;
      case 'chemBlock': return `\\ce{${b.attrs.ce}}`;
      case 'image': return `[${b.attrs.alt}]`;
      case 'callout': return b.content.map(block).join('\n');
      case 'diagram': case 'molecule': return `[${b.attrs.alt}]`;
      default: return '';
    }
  };
  return doc.content.map(block).filter((s) => s !== '').join('\n');
}

/** The first `max` characters of docText on one line (list previews). */
export function docPreview(doc: LrnDoc | null | undefined, max = 160): string {
  const t = docText(doc).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}
