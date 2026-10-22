/**
 * The .docx reader of the Word import (L-Q2; docs/PHASE9-LMS-PLAN.md §8.8), in the browser: the file never reaches the
 * server whole. Pure TS: fflate unzips, xml.ts parses, omml.ts converts the formulas.
 *
 * - Limits are checked on the zip's central directory BEFORE anything is inflated (a first `unzipSync` pass whose
 *   filter extracts nothing): ≤ 2000 entries, every entry's declared size ≤ 20 MB, all of them ≤ 60 MB together. fflate
 *   inflates an entry into a buffer of its DECLARED size, so a lying header cannot grow memory past these. Then only
 *   the parts we read are inflated: word/document.xml (required: else `not_docx`), its relationships, numbering.xml,
 *   styles.xml and the images under word/.
 * - Output: the body's paragraphs in reading order; a table's cells become paragraphs (row by row, `inTable`, `cell`).
 *   A paragraph carries its runs, its pStyle and its list numbering as Word shows it (numId → abstractNum → the level's
 *   numFmt / lvlText / start; counters are shared by the w:num instances of one abstractNum and restarted by a
 *   startOverride the first time its w:num is used — Word's behaviour; deeper levels restart when a level advances).
 * - Runs: text with bold / italic / underline / sub / sup / highlight (direct formatting over the run style over the
 *   paragraph style; `w:b`/`w:bCs` either one, val 0 / false = off; `w:u none` = off; `w:highlight` or a non-auto,
 *   non-white `w:shd` fill = highlight; `w:vanish` hidden text is skipped), breaks (`w:br`, `w:cr`), `w:tab` → a space,
 *   `w:sym` (Symbol / Wingdings), `w:noBreakHyphen`; formulas (`m:oMath` inline, `m:oMathPara` → one display formula per
 *   `m:oMath`); images (DrawingML `a:blip r:embed`, VML `v:imagedata r:id`; a chart / SmartArt / linked picture is an
 *   image with an empty target = unreadable); OLE objects (`o:OLEObject` ProgID: MathType is `Equation.DSMT4`, the old
 *   Equation Editor `Equation.3`). Hyperlinks, smart tags, content controls, simple fields, `w:ins` / `w:moveTo` are
 *   read through; `w:del` / `w:moveFrom` dropped; text boxes ignored.
 */
import { strFromU8, unzipSync } from 'fflate';
import { ommlToLatex } from './omml';
import { attr, child, children, descendants, parseXml, textOf, XmlError, type XmlElement } from './xml';

export type WordImportErrorCode = 'not_docx' | 'too_large' | 'unreadable';

/** Why a file cannot be imported at all (the caller words the code). */
export class WordImportError extends Error {
  readonly code: WordImportErrorCode;
  constructor(code: WordImportErrorCode, message?: string) {
    super(message ?? code);
    this.name = 'WordImportError';
    this.code = code;
  }
}

export const WORD_IMPORT_LIMITS = {
  entries: 2000,
  entryBytes: 20 * 1024 * 1024,
  totalBytes: 60 * 1024 * 1024,
} as const;

export interface DocxTextRun {
  kind: 'text';
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  sub: boolean;
  sup: boolean;
  highlight: boolean;
}
export type DocxRun =
  | DocxTextRun
  | { kind: 'break' }
  | { kind: 'math'; latex: string; display: boolean; unsupported: string[] }
  /** `target` = the image's path in the package (a `media` key); '' = missing, linked or not a picture */
  | { kind: 'image'; target: string }
  | { kind: 'ole'; progId: string };

export interface DocxNumbering {
  numId: number;
  ilvl: number;
  /** the level's w:numFmt (decimal, arabicAbjad, arabicAlpha, lowerLetter, upperLetter, bullet, …) */
  format: string;
  /** this paragraph's counter value at its level */
  index: number;
  /** the level's w:lvlText with the counters filled in, as Word shows it («1.», «أ)») */
  label: string;
  /** the abstractNum whose counters this paragraph advances (one Word list) */
  abstractId: number;
}

export interface DocxParagraph {
  runs: DocxRun[];
  numbering: DocxNumbering | null;
  style: string | null;
  inTable: boolean;
  /** the innermost table cell holding this paragraph (tables numbered in document order) */
  cell: { table: number; row: number; col: number } | null;
}

export interface DocxMedia {
  bytes: Uint8Array;
  /** null = a format the browser cannot show (emf, wmf, tiff, …) */
  mime: string | null;
}

export interface DocxContent {
  paragraphs: DocxParagraph[];
  /** the package's images by path (`word/media/image1.png`) */
  media: Map<string, DocxMedia>;
}

/* ------------------------------------------------------------------ the package */

const DOCUMENT = 'word/document.xml';
const PARTS = new Set([DOCUMENT, 'word/_rels/document.xml.rels', 'word/numbering.xml', 'word/styles.xml']);
const IMAGE_EXT_RE = /\.(png|jpe?g|jpe|jfif|gif|bmp|webp|emf|wmf|tiff?|svg)$/i;
const MIME_BY_EXT: Readonly<Record<string, string>> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', jfif: 'image/jpeg', gif: 'image/gif',
  bmp: 'image/bmp', webp: 'image/webp',
};

/** Namespace URIs → the prefixes this reader expects (transitional and strict OOXML). */
const CANONICAL: Readonly<Record<string, string>> = {
  'http://schemas.openxmlformats.org/wordprocessingml/2006/main': 'w',
  'http://purl.oclc.org/ooxml/wordprocessingml/main': 'w',
  'http://schemas.openxmlformats.org/officeDocument/2006/math': 'm',
  'http://purl.oclc.org/ooxml/officeDocument/math': 'm',
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships': 'r',
  'http://purl.oclc.org/ooxml/officeDocument/relationships': 'r',
  'http://schemas.openxmlformats.org/drawingml/2006/main': 'a',
  'http://purl.oclc.org/ooxml/drawingml/main': 'a',
  'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing': 'wp',
  'http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing': 'wp',
  'http://schemas.openxmlformats.org/drawingml/2006/picture': 'pic',
  'http://purl.oclc.org/ooxml/drawingml/picture': 'pic',
  'urn:schemas-microsoft-com:vml': 'v',
  'urn:schemas-microsoft-com:office:office': 'o',
  'http://schemas.openxmlformats.org/markup-compatibility/2006': 'mc',
  'http://schemas.openxmlformats.org/package/2006/relationships': '',
};

/** Check the limits on the central directory, then inflate the parts we read. */
function unzipDocx(bytes: Uint8Array): Record<string, Uint8Array> {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new WordImportError('not_docx', 'not a zip file');
  let entries = 0;
  let total = 0;
  let hasDocument = false;
  try {
    unzipSync(bytes, {
      filter: (f) => {
        if (++entries > WORD_IMPORT_LIMITS.entries) throw new WordImportError('too_large', 'too many entries');
        if (f.originalSize > WORD_IMPORT_LIMITS.entryBytes) throw new WordImportError('too_large', `${f.name} too large`);
        total += f.originalSize;
        if (total > WORD_IMPORT_LIMITS.totalBytes) throw new WordImportError('too_large', 'package too large');
        if (f.name === DOCUMENT) hasDocument = true;
        return false;
      },
    });
  } catch (e) {
    if (e instanceof WordImportError) throw e;
    throw new WordImportError('not_docx', e instanceof Error ? e.message : 'invalid zip');
  }
  if (!hasDocument) throw new WordImportError('not_docx', `no ${DOCUMENT}`);
  try {
    return unzipSync(bytes, { filter: (f) => PARTS.has(f.name) || (f.name.startsWith('word/') && IMAGE_EXT_RE.test(f.name)) });
  } catch (e) {
    throw new WordImportError('unreadable', e instanceof Error ? e.message : 'corrupt zip entry');
  }
}

function decodeText(b: Uint8Array): string {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  return strFromU8(b);
}

function xmlPart(b: Uint8Array | undefined, name: string): XmlElement | null {
  if (!b) return null;
  try {
    return parseXml(decodeText(b), { canonical: CANONICAL });
  } catch (e) {
    if (e instanceof XmlError) throw new WordImportError(e.message === 'xml_too_large' ? 'too_large' : 'unreadable', `${name}: ${e.message}`);
    throw e;
  }
}

/** A relationship target relative to word/ → its path in the package. */
function resolveTarget(target: string): string {
  let t = target;
  try {
    t = decodeURIComponent(target);
  } catch {
    // keep the raw target
  }
  const parts = (t.startsWith('/') ? t.slice(1) : `word/${t}`).split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}

function readRels(root: XmlElement | null): Map<string, string> {
  const rels = new Map<string, string>();
  for (const rel of children(root ?? undefined, 'Relationship')) {
    const id = attr(rel, 'Id');
    const target = attr(rel, 'Target');
    if (!id || target === undefined) continue;
    rels.set(id, attr(rel, 'TargetMode') === 'External' ? '' : resolveTarget(target));
  }
  return rels;
}

/* ------------------------------------------------------------------ on/off and formatting */

const wVal = (el: XmlElement | undefined): string | undefined => attr(el, 'w:val');

/** A WordprocessingML on/off property: present without a value = on; 0 / false / off = off. */
function onOff(el: XmlElement | undefined): boolean {
  if (!el) return false;
  const v = wVal(el);
  return v === undefined || !(v === '0' || v === 'false' || v === 'off');
}

interface Fmt {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  sub?: boolean;
  sup?: boolean;
  highlight?: boolean;
  hidden?: boolean;
}

const isWhiteOrAuto = (c: string | undefined): boolean => !c || c === 'auto' || /^f{6}$/i.test(c);

/** The formatting a w:rPr sets explicitly (absent properties stay undefined: they inherit). */
function readRPr(rPr: XmlElement | undefined): Fmt {
  const f: Fmt = {};
  if (!rPr) return f;
  const b = child(rPr, 'w:b');
  const bCs = child(rPr, 'w:bCs');
  if (b || bCs) f.bold = onOff(b) || onOff(bCs);
  const i = child(rPr, 'w:i');
  const iCs = child(rPr, 'w:iCs');
  if (i || iCs) f.italic = onOff(i) || onOff(iCs);
  const u = child(rPr, 'w:u');
  if (u) f.underline = (wVal(u) ?? 'single') !== 'none';
  const va = wVal(child(rPr, 'w:vertAlign'));
  if (va) {
    f.sup = va === 'superscript';
    f.sub = va === 'subscript';
  }
  const hl = child(rPr, 'w:highlight');
  const shd = child(rPr, 'w:shd');
  if (hl || shd) {
    const hlOn = !!hl && (wVal(hl) ?? 'none') !== 'none';
    const shdOn = !!shd && (!isWhiteOrAuto(attr(shd, 'w:fill')) || (wVal(shd) === 'solid' && !isWhiteOrAuto(attr(shd, 'w:color'))));
    f.highlight = hlOn || shdOn;
  }
  const vanish = child(rPr, 'w:vanish');
  if (vanish) f.hidden = onOff(vanish);
  return f;
}

/** Spread formatting layers, later ones winning only where they say something. */
function mergeFmt(...layers: Fmt[]): Fmt {
  const out: Fmt = {};
  for (const l of layers) {
    for (const k of Object.keys(l) as (keyof Fmt)[]) if (l[k] !== undefined) out[k] = l[k];
  }
  return out;
}

/* ------------------------------------------------------------------ styles */

interface StyleDef {
  basedOn?: string;
  numId?: number;
  ilvl?: number;
  rFmt: Fmt;
}

class Styles {
  private readonly defs = new Map<string, StyleDef>();

  constructor(root: XmlElement | null) {
    for (const s of children(root ?? undefined, 'w:style')) {
      const id = attr(s, 'w:styleId');
      if (!id) continue;
      const numPr = child(child(s, 'w:pPr'), 'w:numPr');
      const numId = wVal(child(numPr, 'w:numId'));
      const ilvl = wVal(child(numPr, 'w:ilvl'));
      this.defs.set(id, {
        basedOn: wVal(child(s, 'w:basedOn')),
        numId: numId !== undefined ? Number(numId) : undefined,
        ilvl: ilvl !== undefined ? Number(ilvl) : undefined,
        rFmt: readRPr(child(s, 'w:rPr')),
      });
    }
  }

  /** the style chain, the style itself first (cycle-safe) */
  private chain(id: string | null | undefined): StyleDef[] {
    const out: StyleDef[] = [];
    const seen = new Set<string>();
    let cur = id ?? undefined;
    while (cur && !seen.has(cur) && out.length < 20) {
      seen.add(cur);
      const d = this.defs.get(cur);
      if (!d) break;
      out.push(d);
      cur = d.basedOn;
    }
    return out;
  }

  fmt(id: string | null | undefined): Fmt {
    return mergeFmt(...this.chain(id).reverse().map((d) => d.rFmt));
  }

  numPr(id: string | null | undefined): { numId?: number; ilvl?: number } {
    let numId: number | undefined;
    let ilvl: number | undefined;
    for (const d of this.chain(id)) {
      if (numId === undefined && d.numId !== undefined) numId = d.numId;
      if (ilvl === undefined && d.ilvl !== undefined) ilvl = d.ilvl;
    }
    return { numId, ilvl };
  }
}

/* ------------------------------------------------------------------ numbering */

interface NumLevel {
  start: number;
  format: string;
  text: string;
}
interface NumDef {
  abstractId: number;
  overrides: Map<number, { start?: number; level?: Partial<NumLevel> }>;
}

const ARABIC_ALPHA = ['أ', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز', 'س', 'ش', 'ص', 'ض', 'ط', 'ظ', 'ع', 'غ', 'ف', 'ق', 'ك', 'ل', 'م', 'ن', 'هـ', 'و', 'ي'];
const ARABIC_ABJAD = ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي', 'ك', 'ل', 'م', 'ن', 'س', 'ع', 'ف', 'ص', 'ق', 'ر', 'ش', 'ت', 'ث', 'خ', 'ذ', 'ض', 'ظ', 'غ'];

function roman(n: number): string {
  const table: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let out = '';
  let v = Math.max(0, Math.min(n, 3999));
  for (const [k, s] of table) while (v >= k) {
    out += s;
    v -= k;
  }
  return out;
}

/** A counter value in a numbering format, as Word draws it. */
export function formatListNumber(n: number, format: string): string {
  const letters = (base: number): string => (n < 1 ? '' : String.fromCharCode(base + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1));
  switch (format) {
    case 'lowerLetter': return letters(97);
    case 'upperLetter': return letters(65);
    case 'arabicAlpha': return n < 1 ? '' : ARABIC_ALPHA[(n - 1) % ARABIC_ALPHA.length]!;
    case 'arabicAbjad': return n < 1 ? '' : ARABIC_ABJAD[(n - 1) % ARABIC_ABJAD.length]!;
    case 'lowerRoman': return roman(n);
    case 'upperRoman': return roman(n).toUpperCase();
    case 'hindiNumbers': case 'arabicIndic': return String(n).replace(/[0-9]/g, (d) => String.fromCharCode(0x660 + Number(d)));
    case 'decimalZero': return n < 10 ? `0${n}` : String(n);
    case 'bullet': case 'none': return '';
    default: return String(n);
  }
}

class Numbering {
  private readonly abstracts = new Map<number, Map<number, NumLevel>>();
  private readonly nums = new Map<number, NumDef>();
  private readonly counters = new Map<number, (number | undefined)[]>();
  private readonly applied = new Set<string>();

  constructor(root: XmlElement | null) {
    const readLevel = (lvl: XmlElement): Partial<NumLevel> => {
      const out: Partial<NumLevel> = {};
      const start = wVal(child(lvl, 'w:start'));
      if (start !== undefined && Number.isFinite(Number(start))) out.start = Number(start);
      const fmt = wVal(child(lvl, 'w:numFmt'));
      if (fmt !== undefined) out.format = fmt;
      const text = wVal(child(lvl, 'w:lvlText'));
      if (text !== undefined) out.text = text;
      return out;
    };
    for (const a of children(root ?? undefined, 'w:abstractNum')) {
      const id = Number(attr(a, 'w:abstractNumId'));
      if (!Number.isFinite(id)) continue;
      const levels = new Map<number, NumLevel>();
      for (const lvl of children(a, 'w:lvl')) {
        const ilvl = Number(attr(lvl, 'w:ilvl') ?? 0);
        levels.set(ilvl, { start: 0, format: 'decimal', text: '', ...readLevel(lvl) });
      }
      this.abstracts.set(id, levels);
    }
    for (const n of children(root ?? undefined, 'w:num')) {
      const numId = Number(attr(n, 'w:numId'));
      const abstractId = Number(wVal(child(n, 'w:abstractNumId')));
      if (!Number.isFinite(numId) || !Number.isFinite(abstractId)) continue;
      const overrides = new Map<number, { start?: number; level?: Partial<NumLevel> }>();
      for (const o of children(n, 'w:lvlOverride')) {
        const ilvl = Number(attr(o, 'w:ilvl') ?? 0);
        const so = wVal(child(o, 'w:startOverride'));
        const lvl = child(o, 'w:lvl');
        overrides.set(ilvl, { start: so !== undefined ? Number(so) : undefined, level: lvl ? readLevel(lvl) : undefined });
      }
      this.nums.set(numId, { abstractId, overrides });
    }
  }

  private level(def: NumDef, ilvl: number): NumLevel {
    const base = this.abstracts.get(def.abstractId)?.get(ilvl) ?? { start: 0, format: 'decimal', text: '' };
    const ov = def.overrides.get(ilvl)?.level;
    return ov ? { ...base, ...ov } : base;
  }

  /** Advance the list counters for one numbered paragraph (null when the numbering is none / unknown). */
  next(numId: number, ilvl: number): DocxNumbering | null {
    const def = this.nums.get(numId);
    if (numId === 0 || !def) return null;
    const lvlNo = Math.max(0, Math.min(8, ilvl));
    const level = this.level(def, lvlNo);
    let counters = this.counters.get(def.abstractId);
    if (!counters) {
      counters = [];
      this.counters.set(def.abstractId, counters);
    }
    const ov = def.overrides.get(lvlNo);
    const key = `${numId}:${lvlNo}`;
    if (ov?.start !== undefined && Number.isFinite(ov.start) && !this.applied.has(key)) {
      this.applied.add(key);
      counters[lvlNo] = ov.start - 1;
    }
    const prev = counters[lvlNo];
    const index = (prev === undefined ? level.start - 1 : prev) + 1;
    counters[lvlNo] = index;
    for (let k = lvlNo + 1; k < 9; k++) counters[k] = undefined;
    const label = level.text.replace(/%([1-9])/g, (_m, d: string) => {
      const k = Number(d) - 1;
      const lv = this.level(def, k);
      return formatListNumber(counters[k] ?? lv.start, lv.format);
    });
    return { numId, ilvl: lvlNo, format: level.format, index, label, abstractId: def.abstractId };
  }
}

/* ------------------------------------------------------------------ w:sym */

/** Symbol-font code points (Adobe Symbol encoding) that differ from ASCII. */
const SYMBOL_FONT: Readonly<Record<number, string>> = {
  0x22: '∀', 0x24: '∃', 0x27: '∋', 0x2a: '∗', 0x2d: '−', 0x40: '≅', 0x41: 'Α', 0x42: 'Β', 0x43: 'Χ', 0x44: 'Δ', 0x45: 'Ε',
  0x46: 'Φ', 0x47: 'Γ', 0x48: 'Η', 0x49: 'Ι', 0x4a: 'ϑ', 0x4b: 'Κ', 0x4c: 'Λ', 0x4d: 'Μ', 0x4e: 'Ν', 0x4f: 'Ο', 0x50: 'Π',
  0x51: 'Θ', 0x52: 'Ρ', 0x53: 'Σ', 0x54: 'Τ', 0x55: 'Υ', 0x56: 'ς', 0x57: 'Ω', 0x58: 'Ξ', 0x59: 'Ψ', 0x5a: 'Ζ', 0x5c: '∴',
  0x5e: '⊥', 0x61: 'α', 0x62: 'β', 0x63: 'χ', 0x64: 'δ', 0x65: 'ε', 0x66: 'φ', 0x67: 'γ', 0x68: 'η', 0x69: 'ι', 0x6a: 'ϕ',
  0x6b: 'κ', 0x6c: 'λ', 0x6d: 'μ', 0x6e: 'ν', 0x6f: 'ο', 0x70: 'π', 0x71: 'θ', 0x72: 'ρ', 0x73: 'σ', 0x74: 'τ', 0x75: 'υ',
  0x76: 'ϖ', 0x77: 'ω', 0x78: 'ξ', 0x79: 'ψ', 0x7a: 'ζ', 0x7e: '∼', 0xa2: '′', 0xa3: '≤', 0xa5: '∞', 0xab: '↔', 0xac: '←',
  0xad: '↑', 0xae: '→', 0xaf: '↓', 0xb0: '°', 0xb1: '±', 0xb2: '″', 0xb3: '≥', 0xb4: '×', 0xb5: '∝', 0xb6: '∂', 0xb7: '•',
  0xb8: '÷', 0xb9: '≠', 0xba: '≡', 0xbb: '≈', 0xbc: '…', 0xc4: '⊗', 0xc5: '⊕', 0xc6: '∅', 0xc7: '∩', 0xc8: '∪', 0xc9: '⊃',
  0xca: '⊇', 0xcb: '⊄', 0xcc: '⊂', 0xcd: '⊆', 0xce: '∈', 0xcf: '∉', 0xd0: '∠', 0xd1: '∇', 0xd5: '∏', 0xd6: '√', 0xd7: '⋅',
  0xd8: '¬', 0xd9: '∧', 0xda: '∨', 0xdb: '⇔', 0xdc: '⇐', 0xdd: '⇑', 0xde: '⇒', 0xdf: '⇓', 0xe5: '∑', 0xf2: '∫',
};
const WINGDINGS: Readonly<Record<number, string>> = { 0xfc: '✓', 0xfb: '✗', 0xfd: '☒', 0xfe: '☑', 0x6f: '☐', 0xa8: '☐' };
const WINGDINGS_2: Readonly<Record<number, string>> = { 0x50: '✓', 0x4f: '✗', 0x52: '☑', 0x54: '☒', 0xa3: '☐' };

function symChar(sym: XmlElement): string {
  const code = parseInt(attr(sym, 'w:char') ?? '', 16);
  if (!Number.isFinite(code)) return '';
  const c = code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code;
  const font = (attr(sym, 'w:font') ?? '').toLowerCase();
  const mapped = font === 'symbol' ? SYMBOL_FONT[c] : font === 'wingdings' ? WINGDINGS[c] : font === 'wingdings 2' ? WINGDINGS_2[c] : undefined;
  if (mapped) return mapped;
  if (font.startsWith('wingdings') || font === 'webdings') return '';
  return c >= 0x20 && c < 0xf000 ? String.fromCodePoint(c) : '';
}

/* ------------------------------------------------------------------ the body */

const TEXT_BOX = ['w:txbxContent'];

class BodyReader {
  readonly paragraphs: DocxParagraph[] = [];
  private tables = 0;

  constructor(
    private readonly rels: Map<string, string>,
    private readonly numbering: Numbering,
    private readonly styles: Styles,
  ) {}

  blocks(el: XmlElement | undefined, cell: DocxParagraph['cell']): void {
    for (const c of children(el)) {
      switch (c.name) {
        case 'w:p': this.paragraph(c, cell); break;
        case 'w:tbl': this.table(c); break;
        case 'w:sdt': this.blocks(child(c, 'w:sdtContent'), cell); break;
        case 'w:customXml': case 'w:ins': case 'w:moveTo': this.blocks(c, cell); break;
        case 'mc:AlternateContent': this.blocks(child(c, 'mc:Choice') ?? child(c, 'mc:Fallback'), cell); break;
        default: break;
      }
    }
  }

  /** children named `name`, looking through content controls and custom XML wrappers */
  private flat(el: XmlElement, name: string): XmlElement[] {
    const out: XmlElement[] = [];
    for (const c of children(el)) {
      if (c.name === name) out.push(c);
      else if (c.name === 'w:sdt') out.push(...this.flat(child(c, 'w:sdtContent') ?? c, name));
      else if (c.name === 'w:customXml') out.push(...this.flat(c, name));
    }
    return out;
  }

  private table(tbl: XmlElement): void {
    const table = this.tables++;
    this.flat(tbl, 'w:tr').forEach((tr, row) => {
      this.flat(tr, 'w:tc').forEach((tc, col) => this.blocks(tc, { table, row, col }));
    });
  }

  private paragraph(p: XmlElement, cell: DocxParagraph['cell']): void {
    const pPr = child(p, 'w:pPr');
    const style = wVal(child(pPr, 'w:pStyle')) ?? null;
    const numPr = child(pPr, 'w:numPr');
    const fromStyle = this.styles.numPr(style);
    const directNum = wVal(child(numPr, 'w:numId'));
    const directLvl = wVal(child(numPr, 'w:ilvl'));
    const numId = directNum !== undefined ? Number(directNum) : fromStyle.numId;
    const ilvl = directLvl !== undefined ? Number(directLvl) : (fromStyle.ilvl ?? 0);
    const numbering = numId !== undefined && Number.isFinite(numId) ? this.numbering.next(numId, Number.isFinite(ilvl) ? ilvl : 0) : null;
    const runs: DocxRun[] = [];
    this.inline(p, runs, this.styles.fmt(style));
    this.paragraphs.push({ runs: mergeTextRuns(runs), numbering, style, inTable: cell !== null, cell });
  }

  private inline(el: XmlElement | undefined, out: DocxRun[], pFmt: Fmt): void {
    for (const c of children(el)) {
      switch (c.name) {
        case 'w:r': this.run(c, out, pFmt); break;
        case 'w:hyperlink': case 'w:ins': case 'w:moveTo': case 'w:smartTag': case 'w:customXml': case 'w:fldSimple':
        case 'w:dir': case 'w:bdo':
          this.inline(c, out, pFmt);
          break;
        case 'w:sdt': this.inline(child(c, 'w:sdtContent'), out, pFmt); break;
        case 'm:oMath': out.push(this.math(c, false)); break;
        case 'm:oMathPara': for (const m of children(c, 'm:oMath')) out.push(this.math(m, true)); break;
        case 'mc:AlternateContent': this.inline(child(c, 'mc:Choice') ?? child(c, 'mc:Fallback'), out, pFmt); break;
        default: break; // w:pPr, w:del, w:moveFrom, bookmarks, proofing and comment marks
      }
    }
  }

  private math(m: XmlElement, display: boolean): DocxRun {
    const { latex, unsupported } = ommlToLatex(m);
    return { kind: 'math', latex, display, unsupported };
  }

  private run(r: XmlElement, out: DocxRun[], pFmt: Fmt): void {
    const rPr = child(r, 'w:rPr');
    const fmt = mergeFmt(pFmt, this.styles.fmt(wVal(child(rPr, 'w:rStyle'))), readRPr(rPr));
    if (fmt.hidden) return;
    this.runContent(r, out, fmt);
  }

  private runContent(el: XmlElement | undefined, out: DocxRun[], fmt: Fmt): void {
    const text = (t: string): void => {
      if (!t) return;
      out.push({
        kind: 'text', text: t, bold: !!fmt.bold, italic: !!fmt.italic, underline: !!fmt.underline, sub: !!fmt.sub,
        sup: !!fmt.sup && !fmt.sub, highlight: !!fmt.highlight,
      });
    };
    for (const c of children(el)) {
      switch (c.name) {
        case 'w:t': text(textOf(c).replace(/[\t\r\n]/g, ' ')); break;
        case 'w:tab': case 'w:ptab': text(' '); break;
        case 'w:br': case 'w:cr': out.push({ kind: 'break' }); break;
        case 'w:sym': text(symChar(c)); break;
        case 'w:noBreakHyphen': text('-'); break;
        case 'w:drawing': this.drawing(c, out); break;
        case 'w:pict': this.vml(c, out); break;
        case 'w:object': this.object(c, out); break;
        case 'mc:AlternateContent': {
          const before = out.length;
          this.runContent(child(c, 'mc:Choice'), out, fmt);
          if (out.length === before) this.runContent(child(c, 'mc:Fallback'), out, fmt);
          break;
        }
        default: break; // w:rPr, w:fldChar, w:instrText, w:delText, w:softHyphen, footnote references
      }
    }
  }

  private image(id: string | undefined): DocxRun {
    return { kind: 'image', target: (id && this.rels.get(id)) || '' };
  }

  private drawing(d: XmlElement, out: DocxRun[]): void {
    const blips = descendants(d, 'a:blip', TEXT_BOX);
    if (blips.length) {
      for (const b of blips) out.push(this.image(attr(b, 'r:embed')));
      return;
    }
    // a chart, SmartArt or an ink drawing: an image we cannot read
    const uris = descendants(d, 'a:graphicData', TEXT_BOX).map((g) => attr(g, 'uri') ?? '');
    if (uris.some((u) => /chart|diagram|ink/i.test(u))) out.push({ kind: 'image', target: '' });
  }

  private vml(p: XmlElement, out: DocxRun[]): void {
    for (const im of descendants(p, 'v:imagedata', ['v:textbox', ...TEXT_BOX])) out.push(this.image(attr(im, 'r:id') ?? attr(im, 'o:relid')));
  }

  private object(o: XmlElement, out: DocxRun[]): void {
    const ole = descendants(o, 'o:OLEObject')[0];
    if (ole) out.push({ kind: 'ole', progId: attr(ole, 'ProgID') ?? '' });
  }
}

const sameFmt = (a: DocxTextRun, b: DocxTextRun): boolean =>
  a.bold === b.bold && a.italic === b.italic && a.underline === b.underline && a.sub === b.sub && a.sup === b.sup && a.highlight === b.highlight;

/** Adjacent text runs with the same formatting become one (Word splits runs at every edit). */
function mergeTextRuns(runs: DocxRun[]): DocxRun[] {
  const out: DocxRun[] = [];
  for (const r of runs) {
    const last = out[out.length - 1];
    if (r.kind === 'text' && last?.kind === 'text' && sameFmt(last, r)) out[out.length - 1] = { ...last, text: last.text + r.text };
    else out.push(r);
  }
  return out;
}

/** Read a .docx file (see the file comment). Throws WordImportError. */
export function readDocx(bytes: Uint8Array): DocxContent {
  const files = unzipDocx(bytes);
  const document = xmlPart(files[DOCUMENT], DOCUMENT);
  const body = child(document ?? undefined, 'w:body');
  if (!document || !body) throw new WordImportError('unreadable', 'no document body');
  const reader = new BodyReader(
    readRels(xmlPart(files['word/_rels/document.xml.rels'], 'document.xml.rels')),
    new Numbering(xmlPart(files['word/numbering.xml'], 'numbering.xml')),
    new Styles(xmlPart(files['word/styles.xml'], 'styles.xml')),
  );
  reader.blocks(body, null);
  const media = new Map<string, DocxMedia>();
  for (const [name, data] of Object.entries(files)) {
    if (PARTS.has(name)) continue;
    const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();
    media.set(name, { bytes: data, mime: MIME_BY_EXT[ext] ?? null });
  }
  return { paragraphs: reader.paragraphs, media };
}
