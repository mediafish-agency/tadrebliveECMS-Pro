/**
 * TipTap JSON ⇄ LrnDoc (L-W1; docs/PHASE9-LMS-PLAN.md §7.2–§7.3; CONTRACTS «Phase 9 — step 0 / S», S1's findings).
 * The editor speaks TipTap's JSON; the API stores the STRICT LrnDoc (`checkLrnDoc` refuses any unknown node, attribute or
 * mark). This file is the only bridge between them, pure and DOM-free (lrn-doc-mapper.spec.ts):
 *
 *  - `toLrnDoc(json)` maps what the editor holds (and whatever a paste brought in) to a canonical LrnDoc: TipTap's
 *    `dir: 'auto'` on every node and `textAlign: null` disappear (`dir` stays on paragraphs and headings only when
 *    rtl / ltr; `textAlign` start / center / end becomes `align`); table cells lose colspan / rowspan / colwidth (a
 *    colspan becomes that many cells, so the grid stays) and keep paragraphs only; heading levels clamp to 2–4; an
 *    ordered list keeps `start` only above 1; links keep `href` only when https (no credentials, ≤ 500); unknown marks
 *    are dropped and unknown nodes unwrapped (their text kept) or dropped; images without a media id are dropped; empty
 *    containers get the paragraph the schema needs; adjacent text runs with the same marks merge; empty paragraphs at
 *    the end are dropped (TipTap keeps one after a final block: loading a document must not make it «edited»). What was dropped is
 *    reported (the editor's paste notice). Formulas are kept as typed even when too long or invalid: the content
 *    check names them (never a silent cut of LaTeX).
 *  - `fromLrnDoc(doc)` is the reverse (`align` → `textAlign`, the image's attributes as the node holds them).
 * `toLrnDoc(fromLrnDoc(d))` equals `d` for every canonical document.
 * Phase 9b (depth): `callout` (its tone; a callout met INSIDE a callout — directly or in a list / quote within it — is
 * unwrapped, its blocks kept), `diagram` (`{diagramId, version}` positive integers, alt, width; else dropped and
 * reported) and `molecule` (`{smiles, mediaId}`, alt, width; else dropped).
 */
import {
  LRN_DOC_LIMITS, LRN_DOC_SCHEMA_VERSION, type LrnAlign, type LrnBlock, type LrnDoc, type LrnDocKind, type LrnDocOptionalNode, type LrnImageWidth, type LrnInline,
  type LrnListItem, type LrnMark, type LrnParagraph, type LrnTableCell, type LrnTableRow,
} from '@ecms/shared';
import { safeHref } from '../learning-content/lrn-render';

/**
 * Phase 9b (quiz2 + depth): the opt-in nodes the editor maps and checks for a document kind — the API's content check
 * accepts the same (learning/authoring/content-check.ts lrnDocNodesFor): none in an essay, no callout in a choice; a
 * cloze's `blank` counts in a stem only (checkLrnDoc keeps it there by itself).
 */
export const LRN_EDITOR_NODES: readonly LrnDocOptionalNode[] = ['blank', 'callout', 'diagram', 'molecule'];
export const lrnEditorNodesFor = (kind: LrnDocKind): LrnDocOptionalNode[] =>
  kind === 'essay' ? [] : LRN_EDITOR_NODES.filter((n) => kind !== 'choice' || n !== 'callout');

/** TipTap's JSONContent (the subset we read; @tiptap/core's type, kept local so this file needs no TipTap). */
export interface TipTapJson {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: TipTapJson[];
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  text?: string;
}

/** What `toLrnDoc` left out, by kind (`node:<type>`, `mark:<type>`, `link`, `image`, `table`): the editor's notice. */
export type LrnDropReport = string[];

const BLOCK_TYPES = new Set([
  'paragraph', 'heading', 'bulletList', 'orderedList', 'listItem', 'blockquote', 'horizontalRule', 'table', 'tableRow', 'tableCell', 'tableHeader', 'blockMath',
  'chemBlock', 'image', 'callout', 'diagram', 'molecule',
]);
const TONES = new Set(['note', 'tip', 'warning']);
const SMILES_RE = /^[A-Za-z0-9@+\-[\]()\\/%=#$:.*~]+$/;
const posInt = (v: unknown): number | null => (Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) < 2 ** 31 ? Number(v) : null);
const INLINE_TYPES = new Set(['text', 'hardBreak', 'inlineMath', 'chem']);
const SIMPLE_MARKS = new Set(['bold', 'italic', 'underline', 'subscript', 'superscript']);
const ALIGNS = new Set<LrnAlign>(['start', 'center', 'end']);
const WIDTHS = new Set<unknown>(['auto', 25, 50, 75, 100]);

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const note = (report: LrnDropReport | undefined, what: string): void => {
  if (report && !report.includes(what)) report.push(what);
};

/** `{dir?, align?}` of a paragraph / heading, or undefined when both are the defaults. */
function blockAttrs(attrs: Record<string, unknown> | undefined): { dir?: 'rtl' | 'ltr'; align?: LrnAlign } | undefined {
  const out: { dir?: 'rtl' | 'ltr'; align?: LrnAlign } = {};
  const dir = attrs?.['dir'];
  if (dir === 'rtl' || dir === 'ltr') out.dir = dir;
  const align = attrs?.['textAlign'] ?? attrs?.['align'];
  if (ALIGNS.has(align as LrnAlign)) out.align = align as LrnAlign;
  return out.dir || out.align ? out : undefined;
}

function marksOf(marks: TipTapJson['marks'], report?: LrnDropReport): LrnMark[] | undefined {
  const out: LrnMark[] = [];
  for (const m of marks ?? []) {
    if (!m || typeof m.type !== 'string' || out.some((x) => x.type === m.type)) continue;
    if (SIMPLE_MARKS.has(m.type)) {
      out.push({ type: m.type } as LrnMark);
    } else if (m.type === 'link') {
      const href = safeHref(m.attrs?.['href']);
      if (href) out.push({ type: 'link', attrs: { href } });
      else note(report, 'link');
    } else {
      note(report, `mark:${m.type}`);
    }
  }
  if (out.some((m) => m.type === 'subscript') && out.some((m) => m.type === 'superscript')) {
    out.splice(out.findIndex((m) => m.type === 'superscript'), 1);
  }
  return out.length ? out : undefined;
}

const sameMarks = (a: LrnMark[] | undefined, b: LrnMark[] | undefined): boolean =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

function inlines(nodes: TipTapJson[] | undefined, report?: LrnDropReport): LrnInline[] {
  const out: LrnInline[] = [];
  const push = (n: LrnInline): void => {
    const last = out[out.length - 1];
    if (n.type === 'text' && last?.type === 'text' && sameMarks(last.marks, n.marks)) last.text += n.text;
    else out.push(n);
  };
  for (const n of nodes ?? []) {
    switch (n?.type) {
      case 'text': {
        const text = str(n.text);
        if (!text) break;
        const marks = marksOf(n.marks, report);
        push(marks ? { type: 'text', text, marks } : { type: 'text', text });
        break;
      }
      case 'hardBreak': push({ type: 'hardBreak' }); break;
      case 'inlineMath': {
        const latex = str(n.attrs?.['latex']);
        if (latex.trim()) push({ type: 'inlineMath', attrs: { latex } });
        else note(report, 'node:inlineMath');
        break;
      }
      case 'chem': {
        const ce = str(n.attrs?.['ce']);
        if (ce.trim()) push({ type: 'chem', attrs: { ce } });
        else note(report, 'node:chem');
        break;
      }
      case 'blank': {
        // a cloze's blank (P3, L-T): its id only (b1 … b20); the API keeps it to a cloze question's stem
        const id = str(n.attrs?.['id']);
        if (/^b(?:[1-9]|1[0-9]|20)$/.test(id)) push({ type: 'blank', attrs: { id } });
        else note(report, 'node:blank');
        break;
      }
      default:
        // an unknown inline (or a block where inline content belongs): keep its text, drop the wrapper
        note(report, `node:${n?.type ?? '?'}`);
        for (const c of inlines(n?.content, report)) push(c);
    }
  }
  return out;
}

function paragraph(n: TipTapJson, report?: LrnDropReport): LrnParagraph {
  const attrs = blockAttrs(n.attrs);
  const content = inlines(n.content, report);
  return { type: 'paragraph', ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) };
}

/** Any blocks reduced to paragraphs (a table cell's content): headings and list items keep their text. */
function paragraphsOf(nodes: TipTapJson[] | undefined, report?: LrnDropReport): LrnParagraph[] {
  const out: LrnParagraph[] = [];
  for (const n of nodes ?? []) {
    if (n?.type === 'paragraph') out.push(paragraph(n, report));
    else if (n?.type === 'heading') out.push(paragraph({ ...n, type: 'paragraph' }, report));
    else if (n && INLINE_TYPES.has(n.type ?? '')) out.push(paragraph({ type: 'paragraph', content: [n] }, report));
    else if (n?.content?.length) {
      if (n.type !== 'bulletList' && n.type !== 'orderedList' && n.type !== 'listItem' && n.type !== 'blockquote') note(report, `node:${n.type}`);
      out.push(...paragraphsOf(n.content, report));
    } else if (n?.type) note(report, `node:${n.type}`);
  }
  return out;
}

function listItems(nodes: TipTapJson[] | undefined, report?: LrnDropReport, inCallout = false): LrnListItem[] {
  const items: LrnListItem[] = [];
  for (const n of nodes ?? []) {
    const content = blocks(n?.type === 'listItem' ? n.content : [n], report, inCallout);
    items.push({ type: 'listItem', content: content.length ? content : [{ type: 'paragraph' }] });
  }
  return items;
}

function tableRows(n: TipTapJson, report?: LrnDropReport): LrnTableRow[] {
  const rows: LrnTableRow[] = [];
  for (const r of n.content ?? []) {
    if (r?.type !== 'tableRow') {
      note(report, `node:${r?.type ?? '?'}`);
      continue;
    }
    const cells: LrnTableCell[] = [];
    for (const c of r.content ?? []) {
      const type = c?.type === 'tableHeader' ? 'tableHeader' : 'tableCell';
      const content = paragraphsOf(c?.content, report);
      cells.push({ type, content: content.length ? content : [{ type: 'paragraph' }] });
      const span = Number(c?.attrs?.['colspan'] ?? 1);
      if (Number.isInteger(span) && span > 1) {
        note(report, 'table');
        for (let i = 1; i < Math.min(span, LRN_DOC_LIMITS.tableCellsMax); i++) cells.push({ type, content: [{ type: 'paragraph' }] });
      }
      if (Number(c?.attrs?.['rowspan'] ?? 1) > 1) note(report, 'table');
    }
    if (cells.length > LRN_DOC_LIMITS.tableCellsMax) note(report, 'table');
    if (cells.length) rows.push({ type: 'tableRow', content: cells.slice(0, LRN_DOC_LIMITS.tableCellsMax) });
  }
  if (rows.length > LRN_DOC_LIMITS.tableRowsMax) note(report, 'table');
  return rows.slice(0, LRN_DOC_LIMITS.tableRowsMax);
}

function blocks(nodes: TipTapJson[] | undefined, report?: LrnDropReport, inCallout = false): LrnBlock[] {
  const out: LrnBlock[] = [];
  /** inline nodes met where blocks belong are gathered into one paragraph */
  let loose: TipTapJson[] = [];
  const flush = (): void => {
    if (loose.length) out.push(paragraph({ type: 'paragraph', content: loose }, report));
    loose = [];
  };
  for (const n of nodes ?? []) {
    if (!n || typeof n.type !== 'string') continue;
    if (INLINE_TYPES.has(n.type)) {
      loose.push(n);
      continue;
    }
    flush();
    switch (n.type) {
      case 'paragraph': out.push(paragraph(n, report)); break;
      case 'heading': {
        const raw = Number(n.attrs?.['level'] ?? 2);
        const level = (raw <= 2 ? 2 : raw >= 4 ? 4 : 3) as 2 | 3 | 4;
        const attrs = blockAttrs(n.attrs);
        const content = inlines(n.content, report);
        out.push({ type: 'heading', attrs: { level, ...attrs }, ...(content.length ? { content } : {}) });
        break;
      }
      case 'bulletList': {
        const items = listItems(n.content, report, inCallout);
        if (items.length) out.push({ type: 'bulletList', content: items });
        break;
      }
      case 'orderedList': {
        const items = listItems(n.content, report, inCallout);
        const start = Number(n.attrs?.['start'] ?? 1);
        if (!items.length) break;
        out.push(Number.isInteger(start) && start > 1 && start <= LRN_DOC_LIMITS.listStartMax
          ? { type: 'orderedList', attrs: { start }, content: items }
          : { type: 'orderedList', content: items });
        break;
      }
      case 'listItem': out.push(...blocks(n.content, report, inCallout)); break;
      case 'blockquote': {
        const content = blocks(n.content, report, inCallout);
        out.push({ type: 'blockquote', content: content.length ? content : [{ type: 'paragraph' }] });
        break;
      }
      case 'horizontalRule': out.push({ type: 'horizontalRule' }); break;
      case 'table': {
        const rows = tableRows(n, report);
        if (rows.length) out.push({ type: 'table', content: rows });
        break;
      }
      case 'tableRow': case 'tableCell': case 'tableHeader':
        out.push(...paragraphsOf(n.type === 'tableRow' ? n.content?.flatMap((c) => c.content ?? []) : n.content, report));
        break;
      case 'blockMath': {
        const latex = str(n.attrs?.['latex']);
        if (latex.trim()) out.push({ type: 'blockMath', attrs: { latex } });
        else note(report, 'node:blockMath');
        break;
      }
      case 'chemBlock': {
        const ce = str(n.attrs?.['ce']);
        if (ce.trim()) out.push({ type: 'chemBlock', attrs: { ce } });
        else note(report, 'node:chemBlock');
        break;
      }
      case 'image': {
        const mediaId = Number(n.attrs?.['mediaId']);
        if (!Number.isInteger(mediaId) || mediaId <= 0) {
          note(report, 'image');
          break;
        }
        const width = (WIDTHS.has(n.attrs?.['width']) ? n.attrs!['width'] : 'auto') as LrnImageWidth;
        const caption = str(n.attrs?.['caption']).trim().slice(0, LRN_DOC_LIMITS.captionMax);
        out.push({
          type: 'image',
          attrs: { mediaId, alt: str(n.attrs?.['alt']).trim().slice(0, LRN_DOC_LIMITS.altMax), width, ...(caption ? { caption } : {}) },
        });
        break;
      }
      case 'callout': {
        // no callout inside a callout: its blocks join the outer one
        if (inCallout) {
          note(report, 'node:callout');
          out.push(...blocks(n.content, report, true));
          break;
        }
        const tone = TONES.has(n.attrs?.['tone'] as string) ? (n.attrs!['tone'] as 'note' | 'tip' | 'warning') : 'note';
        const content = blocks(n.content, report, true);
        out.push({ type: 'callout', attrs: { tone }, content: content.length ? content : [{ type: 'paragraph' }] });
        break;
      }
      case 'diagram': {
        const diagramId = posInt(n.attrs?.['diagramId']);
        const version = posInt(n.attrs?.['version']);
        if (!diagramId || !version) {
          note(report, 'node:diagram');
          break;
        }
        const width = (WIDTHS.has(n.attrs?.['width']) ? n.attrs!['width'] : 100) as LrnImageWidth;
        out.push({ type: 'diagram', attrs: { diagramId, version, alt: str(n.attrs?.['alt']).trim().slice(0, LRN_DOC_LIMITS.altMax), width } });
        break;
      }
      case 'molecule': {
        const mediaId = posInt(n.attrs?.['mediaId']);
        const smiles = str(n.attrs?.['smiles']).trim();
        if (!mediaId || !smiles || smiles.length > LRN_DOC_LIMITS.smilesMax || !SMILES_RE.test(smiles)) {
          note(report, 'node:molecule');
          break;
        }
        const width = (WIDTHS.has(n.attrs?.['width']) ? n.attrs!['width'] : 'auto') as LrnImageWidth;
        out.push({ type: 'molecule', attrs: { smiles, mediaId, alt: str(n.attrs?.['alt']).trim().slice(0, LRN_DOC_LIMITS.altMax), width } });
        break;
      }
      default:
        note(report, `node:${n.type}`);
        if (n.content?.length) out.push(...blocks(n.content, report, inCallout));
        else if (n.text) loose.push({ type: 'text', text: n.text });
    }
  }
  flush();
  return out;
}

const isBlankParagraph = (b: LrnBlock): boolean => b.type === 'paragraph' && !b.content?.length;

/** The editor's (or a paste's) TipTap JSON → a canonical LrnDoc; `report` collects what was left out. */
export function toLrnDoc(json: TipTapJson | null | undefined, report?: LrnDropReport): LrnDoc {
  const content = blocks(json?.type === 'doc' ? json.content : json ? [json] : [], report);
  // the editor keeps an empty paragraph after a final table / formula / image (TipTap's trailing node): not content
  while (content.length > 1 && isBlankParagraph(content[content.length - 1]!)) content.pop();
  return { type: 'doc', schemaVersion: LRN_DOC_SCHEMA_VERSION, content: content.length ? content : [{ type: 'paragraph' }] };
}

function fromInline(n: LrnInline): TipTapJson {
  switch (n.type) {
    case 'text': return n.marks?.length ? { type: 'text', text: n.text, marks: n.marks.map((m) => ({ ...m })) } : { type: 'text', text: n.text };
    case 'hardBreak': return { type: 'hardBreak' };
    case 'inlineMath': return { type: 'inlineMath', attrs: { latex: n.attrs.latex } };
    case 'chem': return { type: 'chem', attrs: { ce: n.attrs.ce } };
    case 'blank': return { type: 'blank', attrs: { id: n.attrs.id } };
    // Phase 9b (p9b-0): an opt-in node (content.ts LRN_DOC_OPTIONAL_NODES) — the API refuses each until the group that
    // ships it maps it here
    default: return { type: 'text', text: ' ' };
  }
}

const fromBlockAttrs = (attrs: { dir?: string; align?: LrnAlign } | undefined): Record<string, unknown> => ({
  ...(attrs?.dir === 'rtl' || attrs?.dir === 'ltr' ? { dir: attrs.dir } : {}),
  textAlign: attrs?.align ?? null,
});

function fromBlock(b: LrnBlock): TipTapJson {
  switch (b.type) {
    case 'paragraph': return { type: 'paragraph', attrs: fromBlockAttrs(b.attrs), ...(b.content?.length ? { content: b.content.map(fromInline) } : {}) };
    case 'heading': return {
      type: 'heading', attrs: { level: b.attrs.level, ...fromBlockAttrs(b.attrs) }, ...(b.content?.length ? { content: b.content.map(fromInline) } : {}),
    };
    case 'bulletList': return { type: 'bulletList', content: b.content.map((li) => ({ type: 'listItem', content: li.content.map(fromBlock) })) };
    case 'orderedList': return {
      type: 'orderedList', attrs: { start: b.attrs?.start ?? 1 }, content: b.content.map((li) => ({ type: 'listItem', content: li.content.map(fromBlock) })),
    };
    case 'blockquote': return { type: 'blockquote', content: b.content.map(fromBlock) };
    case 'horizontalRule': return { type: 'horizontalRule' };
    case 'table': return {
      type: 'table',
      content: b.content.map((r) => ({ type: 'tableRow', content: r.content.map((c) => ({ type: c.type, content: c.content.map(fromBlock) })) })),
    };
    case 'blockMath': return { type: 'blockMath', attrs: { latex: b.attrs.latex } };
    case 'chemBlock': return { type: 'chemBlock', attrs: { ce: b.attrs.ce } };
    case 'image': return { type: 'image', attrs: { mediaId: b.attrs.mediaId, alt: b.attrs.alt, width: b.attrs.width, caption: b.attrs.caption ?? null } };
    // Phase 9b (depth): the opt-in nodes the editor draws
    case 'callout': return { type: 'callout', attrs: { tone: b.attrs.tone }, content: b.content.map(fromBlock) };
    case 'diagram': return { type: 'diagram', attrs: { diagramId: b.attrs.diagramId, version: b.attrs.version, alt: b.attrs.alt, width: b.attrs.width } };
    case 'molecule': return { type: 'molecule', attrs: { smiles: b.attrs.smiles, mediaId: b.attrs.mediaId, alt: b.attrs.alt, width: b.attrs.width } };
    // an opt-in node another group ships (content.ts LRN_DOC_OPTIONAL_NODES) maps here when it does
    default: return { type: 'paragraph' };
  }
}

/** A stored LrnDoc → the editor's TipTap JSON (null / a broken value → one empty paragraph). */
export function fromLrnDoc(doc: LrnDoc | null | undefined): TipTapJson {
  const content = doc?.type === 'doc' && Array.isArray(doc.content) && doc.content.length ? doc.content : [{ type: 'paragraph' as const }];
  return { type: 'doc', content: content.map(fromBlock) };
}

/**
 * A document's canonical JSON: object keys sorted at every depth. The API stores documents as Postgres `jsonb`, which
 * hands them back with its own key order, so a document the editor sent and the one the save answers are the same
 * document with different JSON strings: the editor compares THIS form, and never resets its content (and the
 * teacher's cursor) for a reordering.
 */
export function canonicalDocJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalDocJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalDocJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** Block types the mapper knows (the paste spec's corpus checks nothing else survives). */
export const LRN_MAPPED_TYPES: ReadonlySet<string> = new Set([...BLOCK_TYPES, ...INLINE_TYPES]);
