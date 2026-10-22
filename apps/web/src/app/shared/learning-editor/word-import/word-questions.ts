/**
 * Word document → question writes (L-Q2; docs/PHASE9-LMS-PLAN.md §8.8). Pure TS over docx.ts's paragraphs: nothing is
 * saved here — the review screen shows every question with its issues, the caller uploads the images (the `images`
 * paths point at placeholder nodes with `mediaId: 0`) and saves through the API, which re-checks everything.
 *
 * LINES. A paragraph is one line; a soft break (`w:br`) splits it only when the part after the break starts with a
 * marker (choices typed one per line with Shift+Enter), else it stays a hard break. Table cells are lines, row by row.
 *
 * QUESTIONS start at
 *  - a level-0 Word-numbered paragraph in a decimal-like format (its counter is the question's number);
 *  - «س1», «س ١:», «سؤال 1», «Q1», «Question 1:» (`typedS`);
 *  - «1-», «1)», «1.», «١-», «(1)», «1/» (`typedNum`; «1.5» and «1-2» are not markers).
 * CHOICES are
 *  - «أ)», «أ-», «أ.», «(أ)», «أ ـ», «ب)» … «هـ)» «و)» …, «a)», «A)», «(a)», «A.»: the first choice of a question must
 *    be the first letter (أ / a / A), so a stem line such as «د. أحمد …» never opens a choice list; several on one line
 *    («أ) 5   ب) 7   ج) 9») are split at the next letter in sequence (abjad أ ب ج د هـ or alphabetical أ ب ت ث)
 *    preceded by a space; a question line holding «أ) … ب) …» keeps its stem before «أ)»;
 *  - a Word-numbered paragraph in a letter format (any level), or at level ≥ 1 (any format), inside a question;
 *  - «1-» / «1)» lines (typed) or a level-0 decimal Word list (a list other than the questions' own) under a question
 *    that is Word-numbered or «س»-marked — THE DISAMBIGUATION: such a line is a choice when it starts the list
 *    (number 1, nothing else chosen yet) or continues a numbered choice list, AND it does not end with a true / false
 *    mark «( )», AND the next line is not a lettered choice (then it is a sub-question with choices of its own), AND
 *    the question is not a one-line instruction («اختر …», «ضع علامة …», «أجب عما يأتي …»). Under a typed «1-»
 *    question a «1-» line is always the next question (number those questions' choices with letters). A «س» / Word
 *    question left with no choices when a nested «1-» question starts is a section heading and is dropped.
 * Lines between the question line and its first choice continue the stem (new paragraphs); after the choices a line
 * holding only an image or a formula joins the last choice, any other line ends the question (headings between
 * sections are dropped). «الشرح: …» / «التفسير: …» / «الحل: …» starts the explanation (following lines continue it).
 *
 * THE KEY, first found wins: «الإجابة: ب» / «الإجابة الصحيحة: ب» / «Answer: B» in the question; the true / false mark
 * «( √ )» / «( صح )» on the line; a `*` right before (or at the end of) a choice; an answer list after the questions
 * («الإجابات: 1-ب، 2-د، 3-أ، ج», lines «4- ب» under it, or a bare line of two or more «n-letter» pairs) or an answer
 * table (a «السؤال» / «الإجابة» header, either orientation, or header-less rows of number / letter pairs) — an entry
 * goes to the closest preceding question with that number, else the n-th question; the choices whose text is wholly
 * bold while the others have no bold at all; the same with highlighting. A letter is matched against the choices' own
 * labels first (a Word list's letters included), then by position (أ ب ج د هـ, A–E, 1–5). Several correct →
 * `mcq_multi` (all_or_nothing); two choices «صح / خطأ», «صواب / خطأ», «√ / ×», «True / False» → `true_false`; a
 * question without choices whose line ends with «( )» (or whose key is صح / خطأ) → `true_false`.
 *
 * CONTENT. Marks bold / italic / underline / sub / sup are kept (a bold key keeps its bold); formulas → inlineMath, a
 * display formula (m:oMathPara) → blockMath; an unsupported formula, a MathType object (OLE) → the text
 * OMML_UNSUPPORTED_TEXT in place; images → an `image` block with `mediaId: 0` (alt WORD_IMAGE_ALT, width auto) and
 * an `images[]` entry; whitespace collapsed and trimmed, never an empty text node. Points 1, no tags.
 */
import {
  checkLrnDoc, LRN_DOC_LIMITS, normalizeArabic, QUIZ_LIMITS,
  type LrnBlock, type LrnDoc, type LrnInline, type LrnMark, type LrnQuestionChoice, type LrnQuestionWrite, type QuestionAnswer,
} from '@ecms/shared';
import type { DocxContent, DocxMedia, DocxNumbering, DocxRun, DocxTextRun } from './docx';
import { OMML_UNSUPPORTED_TEXT } from './omml';

export const WORD_IMAGE_ALT = 'صورة من ملف Word';

/** Issue codes (the review screen words them). `content_invalid` = a document over checkLrnDoc's limits. */
export type WordIssue =
  | 'no_choices' | 'one_choice' | 'too_many_choices' | 'no_key' | 'key_unknown_choice' | 'empty_stem' | 'mathtype'
  | 'math_unsupported' | 'image_unreadable' | 'content_invalid';

export interface WordQuestion {
  /** 1-based position among the imported questions */
  index: number;
  /** the question's own number in the file (Word's counter or the typed one), null when unnumbered */
  number: number | null;
  write: LrnQuestionWrite;
  /** each image placeholder: its package path and the JSON path of its node inside `write` */
  images: { target: string; at: string }[];
  issues: WordIssue[];
}

export interface WordImportResult {
  questions: WordQuestion[];
  /** MathType / Equation Editor objects inside the questions */
  mathType: number;
  /** formulas that could not be converted */
  unsupportedMath: number;
  /** images that are not png / jpeg / gif / bmp / webp, or missing */
  unreadableImages: number;
}

/* ------------------------------------------------------------------ text helpers */

const OBJ = '￼';
const DIGIT = '[0-9\\u0660-\\u0669\\u06F0-\\u06F9]';
const STAR_CHARS = '*＊٭✱★';
const STAR = `[${STAR_CHARS}]`;
const INVISIBLE_RE = /[​‎‏‪-‮⁦-⁩﻿­]/g;

const toLatinDigits = (s: string): string =>
  s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0));

const segText = (segs: readonly DocxRun[]): string =>
  segs.map((s) => (s.kind === 'text' ? s.text : s.kind === 'break' ? '\n' : OBJ)).join('');

/** The runs in [from, to) of their text (segText positions). */
function sliceSegs(segs: readonly DocxRun[], from: number, to: number): DocxRun[] {
  const out: DocxRun[] = [];
  let pos = 0;
  for (const s of segs) {
    const len = s.kind === 'text' ? s.text.length : 1;
    const a = Math.max(from, pos);
    const b = Math.min(to, pos + len);
    if (a < b) out.push(s.kind === 'text' ? { ...s, text: s.text.slice(a - pos, b - pos) } : s);
    pos += len;
  }
  return out;
}

/** Has the runs anything to show (text, a formula, an image, an object)? */
const hasContent = (segs: readonly DocxRun[]): boolean => segs.some((s) => (s.kind === 'text' ? /\S/.test(s.text) : s.kind !== 'break'));

/* ------------------------------------------------------------------ markers */

/** choice letters in order (normalized); one past the ten choices allowed, so an eleventh is seen and reported */
const ABJAD = ['ا', 'ب', 'ج', 'د', 'ه', 'و', 'ز', 'ح', 'ط', 'ي', 'ك', 'ل'];
const ALPHA = ['ا', 'ب', 'ت', 'ث', 'ج', 'ح', 'خ', 'د', 'ذ', 'ر', 'ز'];
const AR_LETTER = '(?:هـ|[أاإآبتثجحخدذرزوىيطهكل])';
const LAT_LETTER = '[a-lA-L]';

/** «س1», «س ١:», «سؤال 1», «Q1», «Question 3:» */
const Q_S_RE = new RegExp(`^\\s*(?:س|سؤال|السؤال|Q|Question)\\s*\\.?\\s*[(\\[]?\\s*(${DIGIT}{1,4})\\s*[)\\]]?\\s*[:：\\-–—.)/]?\\s*`, 'i');
/** «السؤال الأول:», «سؤال ثانٍ -» … (an ordinal instead of a number) */
const ORDINALS = ['اول', 'ثاني', 'ثالث', 'رابع', 'خامس', 'سادس', 'سابع', 'ثامن', 'تاسع', 'عاشر'];
const Q_ORD_RE = /^\s*(?:ال)?سؤال\s+(?:ال)?(أول|اول|ثاني|ثانى|ثان|ثالث|رابع|خامس|سادس|سابع|ثامن|تاسع|عاشر)[ًٌٍَُِّْ]*\s*[:：\-–—.)]?\s*/;
/** «أولاً:», «ثانيًا -»: a section heading (it ends the current question and is dropped) */
const SECTION_RE = /^\s*(?:أول|اول|ثاني|ثانى|ثالث|رابع|خامس|سادس|سابع|ثامن|تاسع|عاشر)[اًٌٍَُِّْ]*\s*[:：\-–—]/;
/** «1-», «1)», «1.», «١-», «(1)», «1/» at a position (sticky) */
const NUM_AT_RE = new RegExp(`(${STAR})?\\s*(?:\\(\\s*(${DIGIT}{1,4})\\s*\\)|(${DIGIT}{1,4})\\s*(?:[)\\]]|[-–—](?!${DIGIT})|\\.(?!${DIGIT})|/(?!${DIGIT})))\\s*`, 'y');
/**
 * «أ)», «(أ)», «[أ]», «أ-», «أ.», «أ/», «أ ـ», «a)», «(a)», «A.» at a position (sticky). An Arabic letter also takes a
 * mirrored parenthesis («أ(», «)أ(»): the Arabic keyboard swaps the two keys, so what looks right on screen may be
 * stored the other way round.
 */
const LETTER_AT_RE = new RegExp(
  `(${STAR})?\\s*(?:\\(\\s*(${AR_LETTER}|${LAT_LETTER})\\s*\\)|\\[\\s*(${AR_LETTER}|${LAT_LETTER})\\s*\\]|\\)\\s*(${AR_LETTER})\\s*\\(`
  + `|(${AR_LETTER})\\s*(?:[)\\](/]|[-–—.:]|ـ+)|(${LAT_LETTER})\\s*(?:[)\\]]|[.:\\-–—](?=\\s|$)))\\s*`,
  'y',
);

interface Marker {
  /** normalized: Arabic without hamza / tatweel, Latin lower case, Latin digits */
  label: string;
  family: 'ar' | 'lat' | 'num';
  start: number;
  /** where the content after the marker starts */
  end: number;
  star: boolean;
}

const normLabel = (raw: string): string => normalizeArabic(raw).replace(/\s/g, '');
const firstNonSpace = (s: string): number => {
  const m = /\S/.exec(s);
  return m ? m.index : s.length;
};

function letterAt(text: string, pos: number): Marker | null {
  LETTER_AT_RE.lastIndex = pos;
  const m = LETTER_AT_RE.exec(text);
  if (!m) return null;
  const raw = m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? '';
  return { label: normLabel(raw), family: /[a-l]/i.test(raw) ? 'lat' : 'ar', start: pos, end: pos + m[0].length, star: !!m[1] };
}

function numAt(text: string, pos: number): Marker | null {
  NUM_AT_RE.lastIndex = pos;
  const m = NUM_AT_RE.exec(text);
  if (!m) return null;
  return { label: String(Number(toLatinDigits(m[2] ?? m[3] ?? ''))), family: 'num', start: pos, end: pos + m[0].length, star: !!m[1] };
}

const isFirstLabel = (l: string): boolean => l === 'ا' || l === 'a' || l === '1';

function successors(l: string): string[] {
  if (/^\d+$/.test(l)) return [String(Number(l) + 1)];
  if (/^[a-z]$/.test(l)) return [String.fromCharCode(l.charCodeAt(0) + 1)];
  const out: string[] = [];
  const a = ABJAD.indexOf(l);
  if (a >= 0 && a + 1 < ABJAD.length) out.push(ABJAD[a + 1]!);
  const b = ALPHA.indexOf(l);
  if (b >= 0 && b + 1 < ALPHA.length) out.push(ALPHA[b + 1]!);
  return out;
}

/** The next marker in sequence after `prev` on the same line, preceded by whitespace. */
function nextMarker(text: string, from: number, prev: Marker): Marker | null {
  const want = successors(prev.label);
  for (let i = Math.max(from, 1); i < text.length; i++) {
    if (!/\s/.test(text[i - 1]!) || /\s/.test(text[i]!)) continue;
    const m = prev.family === 'num' ? numAt(text, i) : letterAt(text, i);
    if (m && m.family === prev.family && want.includes(m.label)) return m;
  }
  return null;
}

/** A question line holding its choices: the first «أ)» / «a)» after a space that is followed by «ب)» / «b)». */
function inlineChoicesStart(text: string, from: number): Marker | null {
  for (let i = from + 1; i < text.length; i++) {
    if (!/\s/.test(text[i - 1]!) || /\s/.test(text[i]!)) continue;
    const m = letterAt(text, i);
    if (m && isFirstLabel(m.label) && nextMarker(text, m.end, m)) return m;
  }
  return null;
}

/* ------------------------------------------------------------------ keys */

/** One answer token: a letter, a number, a true / false word (a token may be both, e.g. «F»). */
interface KeyTok {
  letter?: string;
  num?: number;
  tf?: boolean;
}

const TRUE_WORDS = new Set(['صح', 'صحيح', 'صحيحه', 'صواب', 'نعم', 'true', 't', 'yes', '√', '✓', '✔', '☑', '✅']);
const FALSE_WORDS = new Set(['خطا', 'خاطي', 'خاطيه', 'غلط', 'لا', 'false', 'f', 'no', '×', '✗', '✘', '☒', '❌', 'x']);

function keyToken(part: string, allowNumbers: boolean): KeyTok | null {
  const n = normalizeArabic(part).replace(new RegExp(`${STAR}|[:.()\\[\\]«»"'“”]`, 'g'), '');
  if (!n) return null;
  const tok: KeyTok = {};
  if (TRUE_WORDS.has(n)) tok.tf = true;
  else if (FALSE_WORDS.has(n)) tok.tf = false;
  if (/^[a-l]$/.test(n) || ABJAD.includes(n) || ALPHA.includes(n)) tok.letter = n;
  else if (allowNumbers && /^(?:[1-9]|10)$/.test(n)) tok.num = Number(n);
  return tok.tf !== undefined || tok.letter !== undefined || tok.num !== undefined ? tok : null;
}

/** «ب», «(ب)», «أ، ج», «ب و د», «B», «2», «صح» → tokens; null when anything is not an answer. */
function parseKeyValue(raw: string, allowNumbers = true): KeyTok[] | null {
  const parts = toLatinDigits(raw).replace(/[«»"“”()[\]{}.。!]/g, ' ').split(/[\s،,;؛/+&]+/).filter(Boolean);
  const kept = parts.filter((p, i) => !((p === 'و' || p.toLowerCase() === 'and') && i > 0 && i < parts.length - 1));
  if (!kept.length) return null;
  const out: KeyTok[] = [];
  for (const p of kept) {
    const t = keyToken(p, allowNumbers);
    if (!t) return null;
    out.push(t);
  }
  return out;
}

/** «الإجابة: ب», «الإجابة الصحيحة هي (ب)», «الجواب: صح», «Answer: B» */
const KEY_LINE_RE = /^\s*(?:(?:ال)?[إاأ]جاب[ةه](?:\s+(?:ال)?صحيح[ةه])?|الجواب(?:\s+الصحيح)?|الحل|(?:the\s+)?(?:correct\s+)?answer|key)\s*(?:هي|هى|is)?\s*[:：\-–—=]?\s*/i;
/** «الشرح:», «التفسير -», «الحل:», «Explanation:» */
const EXPLAIN_RE = /^\s*(?:(?:ال)?(?:شرح|تفسير|توضيح|تعليل|حل)|explanation|solution|reason)\s*[:：\-–—]\s*/i;
/** on normalizeArabic'd text: «الإجابات:», «نموذج الإجابة», «مفتاح الإجابات», «Answers:», «Answer key» */
const ANSWERS_RE = /^\s*(?:(?:نموذج|مفتاح)\s+(?:ال)?(?:اجابه|اجابات|حل|حلول)|(?:ال)?اجابات|الحلول|answers|answer\s+(?:key|sheet))(?:\s+(?:الصحيحه|النموذجيه))?\s*[:：\-–—]?\s*/i;
/** a one-line section instruction (normalizeArabic'd) */
const INSTRUCTION_RE = /(?:ضع\s+علام|اختر|تخير|اجب\s+عن|اجب\s+عما|صح\s+ام\s+خطا|صواب\s+ام\s+خطا|علل|اكمل|اكتب\s+المصطلح|صوب\s+ما|بين\s+الاقواس|بين\s+القوسين|choose|answer\s+the\s+following|true\s+or\s+false|complete\s+the|fill\s+in)/i;

function keyLine(text: string): KeyTok[] | null {
  const m = KEY_LINE_RE.exec(text);
  return m ? parseKeyValue(text.slice(m[0].length)) : null;
}

interface Entry {
  n: number;
  toks: KeyTok[];
}

/** «1-ب، 2-د، 3-أ، ج» → entries (a number with no delimiter right after an entry start is its value). */
function parseEntries(normText: string, allowNumberValues: boolean): Entry[] | null {
  const toks = normText.match(/\d{1,4}|[^\s\d،,;؛|/\\\-–—:.=()[\]{}]+|[-–—):.=]/g) ?? [];
  const out: Entry[] = [];
  let cur: Entry | null = null;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]!;
    if (/^\d+$/.test(t)) {
      const nx = toks[i + 1];
      if (cur && !cur.toks.length && !(nx && /^[-–—):.=]$/.test(nx))) {
        const k = allowNumberValues ? keyToken(t, true) : null;
        if (!k) return null;
        cur.toks.push(k);
        continue;
      }
      cur = { n: Number(t), toks: [] };
      out.push(cur);
      continue;
    }
    if (/^[-–—):.=]$/.test(t)) continue;
    if (!cur) return null;
    if ((t === 'و' || t === 'and') && cur.toks.length) continue;
    const k = keyToken(t, false);
    if (!k) return null;
    cur.toks.push(k);
  }
  return out.some((e) => !e.toks.length) ? null : out;
}

/** «الإجابات: …» header → the rest's entries ([] when the header stands alone); null when not a header. */
function answersHeader(text: string): Entry[] | null {
  const norm = toLatinDigits(normalizeArabic(text));
  const m = ANSWERS_RE.exec(norm);
  if (!m) return null;
  const rest = norm.slice(m[0].length);
  if (!rest.trim()) return [];
  return parseEntries(rest, true);
}

/** A true / false mark: «( )» (blank) or «( √ )» / «( صح )» at the end of a line (or at its start). */
function tfMark(text: string): { value: boolean | null; from: number; to: number } | null {
  const value = (inner: string): boolean | null | undefined => {
    const t = inner.trim();
    if (!t) return null;
    // «f (x)» is a formula, not a mark: single Latin letters never count
    if (/^[a-z]$/i.test(t)) return undefined;
    const k = keyToken(t.replace(/\s+/g, ''), false);
    return k?.tf;
  };
  // either parenthesis on either side (the Arabic keyboard's mirrored keys)
  const end = /(^|\s)[()[\]（）]([^()[\]（）\n]{0,16})[()[\]（）]\s*[.؟?!]?\s*$/.exec(text);
  if (end) {
    const v = value(end[2]!);
    if (v !== undefined) return { value: v, from: end.index + end[1]!.length, to: text.length };
  }
  const start = /^\s*[()[\]（）]([^()[\]（）\n]{0,16})[()[\]（）](?=\s)/.exec(text);
  if (start) {
    const v = value(start[1]!);
    if (v !== undefined) return { value: v, from: 0, to: start[0].length };
  }
  return null;
}

/* ------------------------------------------------------------------ lines */

interface Line {
  segs: DocxRun[];
  text: string;
  num: DocxNumbering | null;
  table: number | null;
}

function cleanRuns(runs: readonly DocxRun[]): DocxRun[] {
  const out: DocxRun[] = [];
  for (const r of runs) {
    if (r.kind !== 'text') out.push(r);
    else {
      const text = r.text.replace(INVISIBLE_RE, '').replace(/[\t\r\n]/g, ' ');
      if (text) out.push({ ...r, text });
    }
  }
  return out;
}

/** Does this text start a new logical line (used to split a paragraph at its soft breaks)? */
function startsWithMarker(text: string): boolean {
  const s = firstNonSpace(text);
  return Q_S_RE.test(text) || Q_ORD_RE.test(text) || SECTION_RE.test(text) || !!numAt(text, s) || !!letterAt(text, s) || !!keyLine(text)
    || EXPLAIN_RE.test(text) || answersHeader(text) !== null;
}

function buildLines(content: DocxContent): Line[] {
  const lines: Line[] = [];
  for (const p of content.paragraphs) {
    const parts: DocxRun[][] = [[]];
    for (const r of cleanRuns(p.runs)) {
      if (r.kind === 'break') parts.push([]);
      else parts[parts.length - 1]!.push(r);
    }
    let paraLine: Line | null = null;
    parts.forEach((part, k) => {
      const text = segText(part);
      if (k > 0 && paraLine && !startsWithMarker(text)) {
        paraLine.segs.push({ kind: 'break' }, ...part);
        paraLine.text = segText(paraLine.segs);
        return;
      }
      paraLine = { segs: part, text, num: k === 0 ? p.numbering : null, table: p.cell?.table ?? null };
      lines.push(paraLine);
    });
  }
  return lines;
}

type NumKind = 'number' | 'letter' | 'bullet';
function numKind(format: string): NumKind {
  if (format === 'bullet' || format === 'none') return 'bullet';
  if (/letter|alpha|abjad|roman|vowel|consonant/i.test(format)) return 'letter';
  return 'number';
}

/* ------------------------------------------------------------------ answer tables */

const Q_HEAD_RE = /^(?:السوال|رقم السوال|السوال رقم|رقم|م|ن|question|q|no|number|#)$/i;
const A_HEAD_RE = /^(?:الاجابه|الاجابه الصحيحه|الاجابات|الجواب|الحل|answer|answers|key|correct answer)$/i;

function answerTable(cells: { row: number; col: number; text: string }[], allowHeaderless: boolean): Entry[] | null {
  const grid: string[][] = [];
  for (const c of cells) {
    const row = (grid[c.row] ??= []);
    const t = toLatinDigits(normalizeArabic(c.text)).replace(/\s+/g, ' ').trim();
    row[c.col] = row[c.col] ? `${row[c.col]} ${t}`.trim() : t;
  }
  const rows = Array.from(grid, (r) => Array.from(r ?? [], (x) => x ?? ''));
  const int = (s: string | undefined): number | null => {
    const m = /^\(?\s*(\d{1,4})\s*[).\-]?$/.exec(s ?? '');
    return m ? Number(m[1]) : null;
  };
  const out: Entry[] = [];
  const add = (n: number | null, v: string | undefined, nums: boolean): boolean => {
    if (n === null || !v) return false;
    const toks = parseKeyValue(v, nums);
    if (!toks) return false;
    out.push({ n, toks });
    return true;
  };
  // a header row: «السؤال» | «الإجابة» columns
  const head = rows[0] ?? [];
  const qc = head.findIndex((h) => Q_HEAD_RE.test(h));
  const ac = head.findIndex((h) => A_HEAD_RE.test(h));
  if (qc >= 0 && ac >= 0) {
    for (const r of rows.slice(1)) add(int(r[qc]), r[ac], true);
    return out.length ? out : null;
  }
  // header columns: a «السؤال» row followed by a «الإجابة» row
  for (let r = 0; r + 1 < rows.length; r++) {
    if (Q_HEAD_RE.test(rows[r]![0] ?? '') && A_HEAD_RE.test(rows[r + 1]![0] ?? '')) {
      for (let c = 1; c < rows[r]!.length; c++) add(int(rows[r]![c]), rows[r + 1]![c], true);
    }
  }
  if (out.length) return out;
  if (!allowHeaderless || !rows.length) return null;
  // no header: every row is number / letter pairs …
  const pairs = rows.every((r) => {
    const cellsOf = r.filter((x) => x !== '');
    if (!cellsOf.length || cellsOf.length % 2) return false;
    for (let i = 0; i < cellsOf.length; i += 2) if (!add(int(cellsOf[i]), cellsOf[i + 1], false)) return false;
    return true;
  });
  if (pairs && out.length) return out;
  out.length = 0;
  // … or a row of numbers over a row of letters
  if (rows.length % 2 === 0) {
    for (let r = 0; r < rows.length; r += 2) {
      const top = rows[r]!;
      const bottom = rows[r + 1]!;
      if (!top.length || top.length !== bottom.length) return null;
      for (let c = 0; c < top.length; c++) if (!add(int(top[c]), bottom[c], false)) return null;
    }
    return out.length ? out : null;
  }
  return null;
}

/* ------------------------------------------------------------------ drafts */

interface ChoiceDraft {
  label: string | null;
  paras: DocxRun[][];
  star: boolean;
}

interface QDraft {
  number: number | null;
  origin: 'word' | 'typedS' | 'typedNum';
  listKey: number | null;
  stem: DocxRun[][];
  choices: ChoiceDraft[];
  choiceMode: 'letter' | 'word' | 'typedNum' | null;
  choiceListKey: number | null;
  section: 'stem' | 'choices' | 'explanation' | 'after';
  keyTokens: KeyTok[] | null;
  listKeys: KeyTok[] | null;
  explanation: DocxRun[][] | null;
  /** a true / false mark on a stem line: its value (null = blank) and where to cut it */
  tf: { value: boolean | null; para: number; from: number; to: number } | null;
}

/** Split a choice line at its markers (several choices on one line). */
function splitChoices(line: Line, first: Marker): ChoiceDraft[] {
  const out: ChoiceDraft[] = [];
  let cur = first;
  for (;;) {
    const nx = nextMarker(line.text, cur.end, cur);
    out.push({ label: cur.label, paras: [sliceSegs(line.segs, cur.end, nx ? nx.start : line.text.length)], star: cur.star });
    if (!nx) break;
    cur = nx;
  }
  return out;
}

/** The label of a Word-numbered choice («ب», «b», «2»), normalized like a typed one. */
function wordLabel(num: DocxNumbering): string {
  const map: Record<string, (n: number) => string> = {
    arabicAbjad: (n) => ABJAD[n - 1] ?? '',
    arabicAlpha: (n) => ALPHA[n - 1] ?? '',
    lowerLetter: (n) => (n >= 1 && n <= 26 ? String.fromCharCode(96 + n) : ''),
    upperLetter: (n) => (n >= 1 && n <= 26 ? String.fromCharCode(96 + n) : ''),
  };
  const f = map[num.format];
  return f ? f(num.index) : String(num.index);
}

/* ------------------------------------------------------------------ documents */

interface Builder {
  media: Map<string, DocxMedia>;
  issues: Set<WordIssue>;
  images: { target: string; at: string }[];
  counts: { mathType: number; unsupportedMath: number; unreadableImages: number };
}

const isEquationObject = (progId: string): boolean => /^equation\./i.test(progId) || /mathtype/i.test(progId);

function marksOf(r: DocxTextRun): LrnMark[] | undefined {
  const m: LrnMark[] = [];
  if (r.bold) m.push({ type: 'bold' });
  if (r.italic) m.push({ type: 'italic' });
  if (r.underline) m.push({ type: 'underline' });
  if (r.sub) m.push({ type: 'subscript' });
  else if (r.sup) m.push({ type: 'superscript' });
  return m.length ? m : undefined;
}

const sameMarks = (a: LrnMark[] | undefined, b: LrnMark[] | undefined): boolean =>
  JSON.stringify(a ?? []) === JSON.stringify(b ?? []);

const textNode = (text: string, marks?: LrnMark[]): LrnInline => (marks ? { type: 'text', text, marks } : { type: 'text', text });

/** Collapse whitespace, merge equal-mark texts, trim at the edges and around breaks; no empty text node. */
function tidyInline(nodes: LrnInline[]): LrnInline[] {
  let cur = nodes;
  for (let pass = 0; pass < 4; pass++) {
    const merged: LrnInline[] = [];
    for (const n of cur) {
      if (n.type !== 'text') {
        merged.push(n);
        continue;
      }
      const text = n.text.replace(/\s+/g, ' ');
      const marks = /\S/.test(text) ? n.marks : undefined;
      const last = merged[merged.length - 1];
      if (last?.type === 'text' && sameMarks(last.marks, marks)) merged[merged.length - 1] = textNode(last.text + text, last.marks);
      else merged.push(textNode(text, marks));
    }
    while (merged[0]?.type === 'hardBreak') merged.shift();
    while (merged[merged.length - 1]?.type === 'hardBreak') merged.pop();
    const out: LrnInline[] = [];
    merged.forEach((n, i) => {
      if (n.type !== 'text') {
        out.push(n);
        return;
      }
      let t = n.text;
      const prev = out[out.length - 1];
      const next = merged[i + 1];
      if (!prev || prev.type === 'hardBreak' || (prev.type === 'text' && prev.text.endsWith(' '))) t = t.trimStart();
      if (!next || next.type === 'hardBreak') t = t.trimEnd();
      if (t) out.push(textNode(t, n.marks));
    });
    const stable = JSON.stringify(out) === JSON.stringify(cur);
    cur = out;
    if (stable) break;
  }
  return cur;
}

function buildDoc(paras: readonly DocxRun[][], path: string, b: Builder): LrnDoc {
  const blocks: LrnBlock[] = [];
  for (const para of paras) {
    let inline: LrnInline[] = [];
    const flush = (): void => {
      const content = tidyInline(inline);
      if (content.length) blocks.push({ type: 'paragraph', content });
      inline = [];
    };
    const marker = (): void => {
      inline.push({ type: 'text', text: ` ${OMML_UNSUPPORTED_TEXT} ` });
    };
    for (const r of para) {
      switch (r.kind) {
        case 'text': inline.push(textNode(r.text, marksOf(r))); break;
        case 'break': inline.push({ type: 'hardBreak' }); break;
        case 'math':
          if (r.unsupported.length || r.latex.length > LRN_DOC_LIMITS.latexMax) {
            b.issues.add('math_unsupported');
            b.counts.unsupportedMath++;
            marker();
          } else if (r.latex && r.display) {
            flush();
            blocks.push({ type: 'blockMath', attrs: { latex: r.latex } });
          } else if (r.latex) {
            inline.push({ type: 'inlineMath', attrs: { latex: r.latex } });
          }
          break;
        case 'image': {
          const m = r.target ? b.media.get(r.target) : undefined;
          if (!m?.mime) {
            b.issues.add('image_unreadable');
            b.counts.unreadableImages++;
            break;
          }
          flush();
          b.images.push({ target: r.target, at: `${path}.content.${blocks.length}` });
          blocks.push({ type: 'image', attrs: { mediaId: 0, alt: WORD_IMAGE_ALT, width: 'auto' } });
          break;
        }
        case 'ole':
          if (isEquationObject(r.progId)) {
            b.issues.add('mathtype');
            b.counts.mathType++;
            marker();
          }
          break;
      }
    }
    flush();
  }
  return { type: 'doc', schemaVersion: 1, content: blocks.length ? blocks : [{ type: 'paragraph' }] };
}

const docHasContent = (d: LrnDoc): boolean => d.content.some((b) => b.type !== 'paragraph' || !!b.content?.length);

/* ------------------------------------------------------------------ choices and keys */

const STAR_LEAD_RE = new RegExp(`^\\s*${STAR}\\s*`);
const STAR_TRAIL_RE = new RegExp(`\\s*${STAR}\\s*$`);

/** Remove a `*` at the start of the first text / the end of the last text; true when found. */
function stripStar(paras: DocxRun[][]): boolean {
  let found = false;
  const first = paras[0];
  if (first) {
    const i = first.findIndex((s) => s.kind !== 'text' || /\S/.test(s.text));
    const s = first[i];
    if (s?.kind === 'text' && STAR_LEAD_RE.test(s.text)) {
      first[i] = { ...s, text: s.text.replace(STAR_LEAD_RE, '') };
      found = true;
    }
  }
  const last = paras[paras.length - 1];
  if (last) {
    let i = last.length - 1;
    while (i >= 0 && last[i]!.kind === 'text' && !/\S/.test((last[i] as DocxTextRun).text)) i--;
    const s = last[i];
    if (s?.kind === 'text' && STAR_TRAIL_RE.test(s.text)) {
      last[i] = { ...s, text: s.text.replace(STAR_TRAIL_RE, '') };
      found = true;
    }
  }
  return found;
}

const textRuns = (c: ChoiceDraft): DocxTextRun[] =>
  c.paras.flat().filter((s): s is DocxTextRun => s.kind === 'text' && /\S/.test(s.text));

/** The choices wholly bold (highlighted) while every other choice has none: the key. */
function formatKey(choices: ChoiceDraft[], prop: 'bold' | 'highlight'): number[] | null {
  const runs = choices.map(textRuns);
  const whole = runs.map((r) => r.length > 0 && r.every((s) => s[prop]));
  const keyed = whole.flatMap((w, i) => (w ? [i] : []));
  if (!keyed.length || keyed.length >= choices.length) return null;
  return runs.every((r, i) => whole[i] || !r.some((s) => s[prop])) ? keyed : null;
}

/** «صح» / «خطأ» … of a choice made of text only. */
function choiceTf(c: ChoiceDraft): boolean | undefined {
  if (c.paras.flat().some((s) => s.kind !== 'text' && s.kind !== 'break')) return undefined;
  const t = segText(c.paras.flat()).replace(/[\s.()[\]:،,\-]/g, '');
  return t ? keyToken(t, false)?.tf : undefined;
}

const PINNED_RE = /(?:ما\s+سبق|جميع\s+الاجابات|كل\s+الاجابات|of\s+the\s+above|all\s+of\s+these|none\s+of\s+these)/i;

function tokenIndex(t: KeyTok, labels: readonly (string | null)[]): number | null {
  if (t.letter !== undefined) {
    const i = labels.indexOf(t.letter);
    if (i >= 0) return i;
    const latin = /^[a-z]$/.test(t.letter);
    const sameScript = labels.some((l) => l !== null && /^[a-z]$/.test(l) === latin && !/^\d+$/.test(l));
    if (sameScript) return null;
    if (latin) return t.letter.charCodeAt(0) - 97;
    const a = ABJAD.indexOf(t.letter);
    return a >= 0 ? a : ALPHA.indexOf(t.letter);
  }
  if (t.num !== undefined) {
    const i = labels.indexOf(String(t.num));
    return i >= 0 ? i : t.num - 1;
  }
  return null;
}

type Resolved = { idx: number[] } | { tf: boolean } | { unknown: true };

/* ------------------------------------------------------------------ the parser */

/** Turn a read .docx into question writes (see the file comment). */
export function wordToQuestions(content: DocxContent, o: { bankId: number }): WordImportResult {
  const lines = buildLines(content);
  const tables = new Map<number, { row: number; col: number; text: string }[]>();
  for (const p of content.paragraphs) {
    if (!p.cell) continue;
    const list = tables.get(p.cell.table) ?? [];
    list.push({ row: p.cell.row, col: p.cell.col, text: segText(cleanRuns(p.runs)) });
    tables.set(p.cell.table, list);
  }

  const drafts: QDraft[] = [];
  const entries: { at: number; entry: Entry }[] = [];
  const seenTables = new Set<number>();
  const keyTables = new Set<number>();
  let cur: QDraft | null = null;
  let answerMode = false;

  const close = (): void => {
    if (cur) drafts.push(cur);
    cur = null;
  };
  const addEntries = (es: Entry[]): void => {
    for (const entry of es) entries.push({ at: drafts.length, entry });
  };
  const nextLine = (li: number): Line | undefined => {
    for (let j = li + 1; j < lines.length; j++) {
      const l = lines[j]!;
      if (l.text.trim() !== '' && (l.table === null || !keyTables.has(l.table))) return l;
    }
    return undefined;
  };
  const isLetterChoiceLine = (l: Line | undefined): boolean => {
    if (!l) return false;
    if (l.num && (numKind(l.num.format) === 'letter' || l.num.ilvl >= 1)) return true;
    const m = letterAt(l.text, firstNonSpace(l.text));
    return !!m && isFirstLabel(m.label);
  };
  /** a one-paragraph stem that reads as a section instruction */
  const looksLikeHeading = (d: QDraft): boolean =>
    d.stem.length === 1 && INSTRUCTION_RE.test(normalizeArabic(segText(d.stem[0]!)));

  const pushStem = (d: QDraft, segs: DocxRun[]): void => {
    if (!hasContent(segs)) return;
    d.stem.push(segs);
    if (!d.choices.length && !d.tf) {
      const mark = tfMark(segText(segs));
      if (mark) {
        d.tf = { value: mark.value, para: d.stem.length - 1, from: mark.from, to: mark.to };
        d.section = 'after';
      }
    }
  };

  const addChoices = (d: QDraft, list: ChoiceDraft[], mode: QDraft['choiceMode'], listKey: number | null = null): void => {
    d.choices.push(...list);
    d.choiceMode = mode;
    if (listKey !== null) d.choiceListKey = listKey;
    if (d.section !== 'explanation') d.section = 'choices';
  };

  const start = (origin: QDraft['origin'], number: number | null, listKey: number | null, line: Line, from: number): void => {
    const prev = cur;
    // a «س» / Word question left without choices when a nested question starts is a section heading: dropped
    const nested = prev && prev.origin !== origin && prev.origin !== 'typedNum' && (origin === 'typedNum' || prev.origin === 'typedS');
    if (prev && nested && !prev.choices.length && !prev.keyTokens && !prev.tf) cur = null;
    close();
    const d: QDraft = {
      number, origin, listKey, stem: [], choices: [], choiceMode: null, choiceListKey: null, section: 'stem',
      keyTokens: null, listKeys: null, explanation: null, tf: null,
    };
    cur = d;
    const inl = inlineChoicesStart(line.text, from);
    if (inl) {
      pushStem(d, sliceSegs(line.segs, from, inl.start));
      addChoices(d, splitChoices(line, inl), 'letter');
    } else {
      pushStem(d, sliceSegs(line.segs, from, line.text.length));
    }
  };

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    const text = line.text;
    if (!text.trim()) continue;

    // an answer table
    if (line.table !== null) {
      if (keyTables.has(line.table)) continue;
      if (!seenTables.has(line.table)) {
        seenTables.add(line.table);
        const es = answerTable(tables.get(line.table) ?? [], drafts.length > 0 || cur !== null);
        if (es) {
          keyTables.add(line.table);
          close();
          addEntries(es);
          continue;
        }
      }
    }

    // an answer list
    const header = answersHeader(text);
    if (header) {
      close();
      answerMode = true;
      addEntries(header);
      continue;
    }
    if (answerMode) {
      const es = parseEntries(toLatinDigits(normalizeArabic(text)), true);
      if (es?.length) {
        addEntries(es);
        continue;
      }
      answerMode = false;
    }
    const bare = parseEntries(toLatinDigits(normalizeArabic(text)), false);
    if (bare && bare.length >= 2) {
      close();
      answerMode = true;
      addEntries(bare);
      continue;
    }

    // the key and the explanation of the current question
    const c0 = cur as QDraft | null;
    if (c0) {
      const key = keyLine(text);
      if (key) {
        c0.keyTokens = key;
        if (c0.section === 'choices') c0.section = 'after';
        continue;
      }
      const ex = EXPLAIN_RE.exec(text);
      if (ex) {
        const rest = sliceSegs(line.segs, ex[0].length, text.length);
        c0.explanation = hasContent(rest) ? [rest] : [];
        c0.section = 'explanation';
        continue;
      }
    }

    const s = firstNonSpace(text);
    const num = line.num;
    const kind = num ? numKind(num.format) : null;

    // inside an explanation, only the next question ends it (its «أ)» / «1-» lines are the explanation's own)
    if (c0?.section === 'explanation') {
      const nextQuestion = (num && kind === 'number' && num.ilvl === 0 && c0.origin === 'word' && c0.listKey === num.abstractId)
        || Q_S_RE.test(text) || Q_ORD_RE.test(text) || SECTION_RE.test(text)
        || (c0.origin === 'typedNum' && !!numAt(text, s) && !(num && kind !== 'bullet'));
      if (!nextQuestion) {
        c0.explanation?.push(line.segs);
        continue;
      }
    }

    // Word numbering
    if (num && kind !== 'bullet') {
      if (kind === 'letter' || num.ilvl >= 1) {
        if (c0) {
          const ch: ChoiceDraft = { label: wordLabel(num), paras: [line.segs], star: false };
          addChoices(c0, [ch], 'word', num.abstractId);
          continue;
        }
      } else {
        // the questions' own list is never a choice list
        const ownList = !!c0 && c0.origin === 'word' && c0.listKey === num.abstractId;
        const asChoice = !!c0 && !ownList && c0.section !== 'after' && !tfMark(text) && !inlineChoicesStart(text, s) && (
          (c0.choiceMode === 'word' && c0.choiceListKey === num.abstractId)
          || (!c0.choices.length && num.index === 1 && !isLetterChoiceLine(nextLine(li)) && !looksLikeHeading(c0)));
        if (c0 && asChoice) {
          addChoices(c0, [{ label: wordLabel(num), paras: [line.segs], star: false }], 'word', num.abstractId);
          continue;
        }
        start('word', num.index, num.abstractId, line, 0);
        continue;
      }
    } else if (num && kind === 'bullet' && num.ilvl >= 1 && c0) {
      addChoices(c0, [{ label: null, paras: [line.segs], star: false }], 'word', num.abstractId);
      continue;
    }

    // a typed letter choice
    const letter = letterAt(text, s);
    if (letter && c0 && (c0.choices.length > 0 || isFirstLabel(letter.label))) {
      addChoices(c0, splitChoices(line, letter), 'letter');
      continue;
    }

    // «أولاً:» ends the current question
    if (SECTION_RE.test(text) && !num) {
      close();
      continue;
    }

    // «السؤال الأول:»
    const ord = Q_ORD_RE.exec(text);
    if (ord) {
      start('typedS', ORDINALS.indexOf(normalizeArabic(ord[1]!).replace(/ى$/, 'ي').replace(/^ثان$/, 'ثاني')) + 1 || null, null, line, ord[0].length);
      continue;
    }

    // «س1» / «Q1»
    const qs = Q_S_RE.exec(text);
    if (qs) {
      const digitsAt = text.indexOf(qs[1]!, s);
      const scripted = sliceSegs(line.segs, digitsAt, digitsAt + qs[1]!.length).some((r) => r.kind === 'text' && (r.sup || r.sub));
      if (!scripted) {
        start('typedS', Number(toLatinDigits(qs[1]!)), null, line, qs[0].length);
        continue;
      }
    }

    // a typed number: a choice under a Word / «س» question (see the file comment), else the next question
    const nm = numAt(text, s);
    if (nm) {
      const n = Number(nm.label);
      const asChoice = !!c0 && c0.origin !== 'typedNum' && c0.section !== 'after'
        && (c0.choiceMode === 'typedNum' || (!c0.choices.length && n === 1))
        && !tfMark(text) && !inlineChoicesStart(text, nm.end) && !isLetterChoiceLine(nextLine(li)) && !looksLikeHeading(c0);
      if (c0 && asChoice) {
        addChoices(c0, splitChoices(line, nm), 'typedNum');
        continue;
      }
      start('typedNum', n, null, line, nm.end);
      continue;
    }

    // a plain line
    if (!c0) continue;
    switch (c0.section) {
      case 'stem': pushStem(c0, line.segs); break;
      case 'explanation': c0.explanation?.push(line.segs); break;
      case 'choices': {
        // an image / a formula under a choice, or the text of a marker left empty («أ)» alone) joins the last choice
        const last = c0.choices[c0.choices.length - 1];
        if (last && (!/[\p{L}\p{N}]/u.test(text.replaceAll(OBJ, '')) || !last.paras.some(hasContent))) last.paras.push(line.segs);
        else c0.section = 'after';
        break;
      }
      case 'after': break;
    }
  }
  close();

  // the answer list's entries: the closest preceding question with that number, else the n-th question
  for (const { at, entry } of entries) {
    let target: QDraft | undefined;
    for (let i = Math.min(at, drafts.length) - 1; i >= 0 && !target; i--) if (drafts[i]!.number === entry.n) target = drafts[i];
    target ??= drafts.find((d) => d.number === entry.n) ?? drafts[entry.n - 1];
    if (target && !target.listKeys) target.listKeys = entry.toks;
  }

  const counts = { mathType: 0, unsupportedMath: 0, unreadableImages: 0 };
  const questions: WordQuestion[] = [];
  for (const d of drafts) {
    const hasStem = d.stem.some(hasContent);
    if (!hasStem && !d.choices.length && !d.keyTokens && !d.explanation?.length) continue;
    questions.push(finish(d, questions.length + 1, o.bankId, content.media, counts));
  }
  return { questions, ...counts };
}

/** One draft → its write, image placeholders and issues. */
function finish(d: QDraft, index: number, bankId: number, media: Map<string, DocxMedia>, counts: Builder['counts']): WordQuestion {
  const issues = new Set<WordIssue>();
  const images: { target: string; at: string }[] = [];
  const b: Builder = { media, issues, images, counts };

  let choices = d.choices.map((c) => {
    const paras = c.paras.map((p) => [...p]);
    const star = stripStar(paras) || c.star;
    return { label: c.label, paras, star };
  });
  if (choices.length > QUIZ_LIMITS.choicesMax) {
    issues.add('too_many_choices');
    choices = choices.slice(0, QUIZ_LIMITS.choicesMax);
  }
  const labels = choices.map((c) => c.label);
  const tfs = choices.length === 2 ? choices.map(choiceTf) : [];
  const tfPair = tfs.length === 2 && tfs[0] !== undefined && tfs[1] !== undefined && tfs[0] !== tfs[1] ? (tfs as boolean[]) : null;
  const oneTf = (toks: KeyTok[] | null): boolean => !!toks && toks.length === 1 && toks[0]!.tf !== undefined;
  const tfMode = tfPair !== null || (!choices.length && (!!d.tf || oneTf(d.keyTokens) || oneTf(d.listKeys)));

  const fromToks = (toks: KeyTok[]): Resolved => {
    if (tfMode) {
      const t = toks[0];
      if (toks.length !== 1 || !t) return { unknown: true };
      if (t.tf !== undefined) return { tf: t.tf };
      const i = tfPair ? tokenIndex(t, labels) : null;
      return tfPair && i !== null && (i === 0 || i === 1) ? { tf: tfPair[i]! } : { unknown: true };
    }
    const idx: number[] = [];
    for (const t of toks) {
      const i = tokenIndex(t, labels);
      if (i === null || i < 0 || i >= choices.length) return { unknown: true };
      if (!idx.includes(i)) idx.push(i);
    }
    return { idx: idx.sort((x, y) => x - y) };
  };
  const fromIdx = (idx: number[] | null): Resolved | null => {
    if (!idx?.length) return null;
    if (!tfMode) return { idx };
    return tfPair && idx.length === 1 ? { tf: tfPair[idx[0]!]! } : { unknown: true };
  };
  const stars = choices.flatMap((c, i) => (c.star ? [i] : []));
  const key: Resolved | null =
    (d.keyTokens ? fromToks(d.keyTokens) : null)
    ?? (tfMode && typeof d.tf?.value === 'boolean' ? { tf: d.tf.value } : null)
    ?? fromIdx(stars)
    ?? (d.listKeys ? fromToks(d.listKeys) : null)
    ?? fromIdx(formatKey(choices, 'bold'))
    ?? fromIdx(formatKey(choices, 'highlight'));

  // the stem (a true / false mark is cut from a true / false question)
  const stemParas = d.stem.map((p, i) => {
    if (!tfMode || !d.tf || d.tf.para !== i) return p;
    const len = segText(p).length;
    return [...sliceSegs(p, 0, d.tf.from), ...sliceSegs(p, d.tf.to, len)];
  });
  const stem = buildDoc(stemParas, 'stem', b);
  if (!docHasContent(stem)) issues.add('empty_stem');

  let type: LrnQuestionWrite['type'] = 'mcq_single';
  let answer: QuestionAnswer;
  let outChoices: LrnQuestionChoice[] = [];
  if (tfMode) {
    type = 'true_false';
    if (!key) issues.add('no_key');
    else if (!('tf' in key)) issues.add('key_unknown_choice');
    answer = { value: key && 'tf' in key ? key.tf : true };
  } else {
    if (!choices.length) issues.add('no_choices');
    else if (choices.length === 1) issues.add('one_choice');
    outChoices = choices.map((c, i) => ({
      id: `c${i + 1}`,
      doc: buildDoc(c.paras, `choices.${i}.doc`, b),
      pinned: PINNED_RE.test(normalizeArabic(segText(c.paras.flat()))),
    }));
    if (!key) issues.add('no_key');
    else if (!('idx' in key)) issues.add('key_unknown_choice');
    const idx = key && 'idx' in key ? key.idx : [];
    if (idx.length > 1) type = 'mcq_multi';
    answer = { correct: idx.map((i) => `c${i + 1}`) };
  }

  const explanationDoc = d.explanation?.length ? buildDoc(d.explanation, 'explanation', b) : null;
  const explanation = explanationDoc && docHasContent(explanationDoc) ? explanationDoc : null;

  const write: LrnQuestionWrite = {
    bankId, type, stem, choices: outChoices, answer, explanation, points: 1,
    ...(type === 'mcq_multi' ? { scoring: { mode: 'all_or_nothing' as const } } : {}),
  };

  // the documents as the API will check them (placeholder images count as resolved)
  const withIds = (doc: LrnDoc): unknown => JSON.parse(JSON.stringify(doc).replace(/"mediaId":0/g, '"mediaId":1'));
  const ok = checkLrnDoc(withIds(stem), 'stem').ok
    && outChoices.every((c) => checkLrnDoc(withIds(c.doc), 'choice').ok)
    && (!explanation || checkLrnDoc(withIds(explanation), 'explanation').ok);
  if (!ok) issues.add('content_invalid');

  return { index, number: d.number, write, images, issues: [...issues] };
}
