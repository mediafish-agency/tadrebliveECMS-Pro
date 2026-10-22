import {
  QUESTION_TYPES_P3, QUIZ_LIMITS, checkLrnDoc, docText, lrnDocBlanks, lrnEssayDocOk, normalizeAnswerText,
  type AnyQuestionResponse, type AnyQuestionType, type AttemptItemView, type LearnCoursesResponse, type LearnLessonItem, type LrnBlock, type LrnDoc,
  type LrnInline, type LrnLessonKind, type NumericKey, type QuestionTypeP3, type TextMatchMode,
} from '@ecms/shared';

/**
 * OWNER: L-W3. The learner pages' pure helpers (learn-model.spec.ts): durations, the YouTube watch ranges, the quiz
 * taker's clock and answers. L-T (Phase 9b quiz2): the P3 types' answers — what counts as answered, what is sent, the
 * essay's text ⇄ document, the ordering's moves, the cloze's blanks, the review's per-blank marks.
 */

export const LEARN_KIND_ICONS: Readonly<Record<LrnLessonKind, string>> = {
  video: '@tui.clapperboard',
  youtube: '@tui.circle-play',
  text: '@tui.file-text',
  pdf: '@tui.file-type',
  quiz: '@tui.list-checks',
  /** Phase 9b (p9b-0's compile hunk; player-embeds owns it): a lesson from another platform */
  embed: '@tui.circle-play',
};

/** The choices' letters, as on the printed paper (أ ب ج … / A B C …). */
export const CHOICE_LETTERS = {
  ar: ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'],
  en: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
} as const;

/** Whole minutes of a duration (at least 1 for anything above 0); null for none. */
export function minutesOf(sec: number | null | undefined): number | null {
  if (!sec || sec <= 0) return null;
  return Math.max(1, Math.round(sec / 60));
}

/**
 * «مقرراتي»'s resume card: has the student made any progress yet? A lesson only opened (a few seconds of a video) leaves
 * every course at 0 %: the card then says «ابدأ التعلّم», and «تابع من حيث توقفت» once something counts.
 */
export function learnStarted(d: Pick<LearnCoursesResponse, 'mine'> | null | undefined): boolean {
  return !!d?.mine.some((c) => c.progressPct > 0);
}

/** The lesson the course page's «ابدأ» / «تابع» button opens: the API's next one, else the first open one. */
export function firstOpenLesson(units: { lessons: LearnLessonItem[] }[]): number | null {
  for (const u of units) for (const l of u.lessons) if (l.state === 'open') return l.id;
  return null;
}

/* ------------------------------------------------------------------ YouTube: what was watched */

/**
 * The seconds a YouTube lesson was watched, as [from, to) ranges since the last report (LearnProgressRequest.watched).
 * The player reports its time every ~250 ms while playing: a step forward of up to `gapSec` extends the open range; a
 * jump (a seek) or a pause closes it. `take()` hands the closed ranges and the open one (to now) over and starts again.
 */
export class WatchRanges {
  private done: [number, number][] = [];
  private from: number | null = null;
  private last = 0;

  constructor(private readonly gapSec = 2) {}

  /** The player is at `t` (seconds) and `playing`. */
  tick(t: number, playing: boolean): void {
    if (!Number.isFinite(t) || t < 0) return;
    if (!playing) {
      this.close();
      this.last = t;
      return;
    }
    if (this.from === null) {
      this.from = t;
    } else if (t < this.last || t - this.last > this.gapSec) {
      this.close();
      this.from = t;
    }
    this.last = t;
  }

  /** The current position (seconds). */
  get position(): number {
    return this.last;
  }

  /** The ranges since the last take (rounded to whole seconds, empty ones dropped); the open range continues. */
  take(): [number, number][] {
    const out = [...this.done];
    if (this.from !== null && this.last > this.from) out.push([this.from, this.last]);
    this.done = [];
    if (this.from !== null) this.from = this.last;
    return out.map(([a, b]) => [Math.floor(a), Math.ceil(b)] as [number, number]).filter(([a, b]) => b > a);
  }

  private close(): void {
    if (this.from !== null && this.last > this.from) this.done.push([this.from, this.last]);
    this.from = null;
  }
}

/** A message from the YouTube player's frame (the widget protocol: JSON text) → its time and state, when it says. */
export function youtubeInfo(data: unknown): { time?: number; state?: number; duration?: number } | null {
  let m: unknown = data;
  if (typeof data === 'string') {
    try {
      m = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!m || typeof m !== 'object') return null;
  const o = m as { event?: unknown; info?: unknown };
  if (o.event === 'onStateChange' && typeof o.info === 'number') return { state: o.info };
  if ((o.event === 'infoDelivery' || o.event === 'initialDelivery') && o.info && typeof o.info === 'object') {
    const i = o.info as { currentTime?: unknown; playerState?: unknown; duration?: unknown };
    const out: { time?: number; state?: number; duration?: number } = {};
    if (typeof i.currentTime === 'number') out.time = i.currentTime;
    if (typeof i.playerState === 'number') out.state = i.playerState;
    if (typeof i.duration === 'number') out.duration = i.duration;
    return out;
  }
  return null;
}

/** YouTube ids are 11 characters of [A-Za-z0-9_-]: anything else never reaches a frame's address. */
export const isYoutubeId = (id: string | null | undefined): id is string => !!id && /^[A-Za-z0-9_-]{11}$/.test(id);

/* ------------------------------------------------------------------ the quiz taker */

/**
 * The time left of an attempt, from the SERVER's clock: `serverNow` was the server's time when the view was read at
 * `receivedAt` (the client's clock then); now the server's time is `serverNow + (now − receivedAt)`. null = no deadline.
 */
export function remainingMs(deadlineAt: string | null, serverNow: string, receivedAt: number, now: number): number | null {
  if (!deadlineAt) return null;
  const left = Date.parse(deadlineAt) - (Date.parse(serverNow) + (now - receivedAt));
  return Number.isFinite(left) ? Math.max(0, left) : null;
}

/** «1:05:09» / «12:04» (left to right; the page wraps it in an LTR island). */
export function clockText(ms: number): string {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${m}:${two(sec)}`;
}

/** The polite warnings: the minute marks the timer announces once each (5 and 1 minutes left). */
export const TIMER_WARNINGS_MIN = [5, 1] as const;

/**
 * The warning due at `ms` left: the most urgent mark crossed, unless it was announced (the caller then marks every mark
 * from it up as said: a reload at 30 s left says «دقيقة واحدة», never «5 دقائق» afterwards). null = nothing to say.
 */
export function warningDue(ms: number, announced: ReadonlySet<number>): number | null {
  const crossed = [...TIMER_WARNINGS_MIN].sort((a, b) => a - b).find((m) => ms <= m * 60_000);
  return crossed === undefined || announced.has(crossed) ? null : crossed;
}

/** The P3 types (typed, matched, ordered or written answers: learn-p3.ts draws them). */
export function isP3Type(type: AnyQuestionType): type is QuestionTypeP3 {
  return (QUESTION_TYPES_P3 as readonly string[]).includes(type);
}

/**
 * A response counts as an answer — the API's own rule (places.ts hasAnswer): an empty multi-choice set, order, pairs,
 * text, number or essay does not; a cloze needs one blank filled.
 */
export function isAnswered(r: AnyQuestionResponse | null | undefined): boolean {
  if (!r) return false;
  if ('choices' in r) return r.choices.length > 0;
  if ('order' in r) return r.order.length > 0;
  if ('pairs' in r) return Object.values(r.pairs).some((c) => !!c);
  if ('blanks' in r) return Object.values(r.blanks).some((t) => !!String(t ?? '').trim());
  if ('text' in r) return !!r.text.trim();
  if ('number' in r) return !!r.number.trim();
  if ('doc' in r) return !!docText(r.doc).trim();
  return true;
}

/**
 * What a save sends for a response: null when nothing is in it (an empty text, no blank filled, no pair, an empty
 * essay); else the response without its empty parts (an unfilled blank, a prompt left at «اختر», an empty unit), each
 * text within its limit (the inputs' maxlength already keeps them there).
 */
export function responseToSend(r: AnyQuestionResponse | null | undefined): AnyQuestionResponse | null {
  if (!r || !isAnswered(r)) return null;
  if ('blanks' in r) {
    return { blanks: Object.fromEntries(Object.entries(r.blanks).filter(([, t]) => !!String(t ?? '').trim()).map(([id, t]) => [id, t.slice(0, CLOZE_BLANK_MAX)])) };
  }
  if ('pairs' in r) return { pairs: Object.fromEntries(Object.entries(r.pairs).filter(([, c]) => !!c)) };
  if ('number' in r) {
    const unit = (r.unit ?? '').slice(0, QUIZ_LIMITS.unitMax);
    return { number: r.number.slice(0, QUIZ_LIMITS.numberTextMax), ...(unit.trim() ? { unit } : {}) };
  }
  if ('text' in r) return { text: r.text.slice(0, QUIZ_LIMITS.textMax) };
  return r;
}

/** The response after a tap on a choice (true / false: `value`; one answer: that choice; several: toggled). */
export function tapChoice(type: AnyQuestionType, current: AnyQuestionResponse | null, choice: string | boolean): AnyQuestionResponse | null {
  if (type === 'true_false') return typeof choice === 'boolean' ? { value: choice } : current;
  if (typeof choice !== 'string') return current;
  if (type === 'mcq_single') return { choice };
  const now = current && 'choices' in current ? current.choices : [];
  const next = now.includes(choice) ? now.filter((c) => c !== choice) : [...now, choice];
  return next.length ? { choices: next } : null;
}

/** Whether a choice is picked in a response. */
export function isPicked(r: AnyQuestionResponse | null | undefined, choice: string | boolean): boolean {
  if (!r) return false;
  if ('value' in r) return r.value === choice;
  if ('choice' in r) return r.choice === choice;
  if ('choices' in r) return typeof choice === 'string' && r.choices.includes(choice);
  return false;
}

/** The item numbers without an answer (the submit confirmation lists them). */
export function unanswered(items: readonly Pick<AttemptItemView, 'itemNo'>[], responses: ReadonlyMap<number, AnyQuestionResponse | null>): number[] {
  return items.filter((it) => !isAnswered(responses.get(it.itemNo))).map((it) => it.itemNo);
}

/* ------------------------------------------------------------------ P3: numeric, short text, cloze, matching */

/** A cloze blank's text (QuestionResponse's schema: ≤ 100 characters per blank). */
export const CLOZE_BLANK_MAX = 100;

/** A numeric response's two texts ('' when none). */
export function numericOf(r: AnyQuestionResponse | null | undefined): { number: string; unit: string } {
  return r && 'number' in r ? { number: r.number, unit: r.unit ?? '' } : { number: '', unit: '' };
}

/** A numeric response with one of its texts changed (kept as typed: the API reads «٩٫٨», «2,5»…). */
export function setNumeric(r: AnyQuestionResponse | null | undefined, patch: { number?: string; unit?: string }): AnyQuestionResponse {
  const now = numericOf(r);
  const number = patch.number ?? now.number;
  const unit = patch.unit ?? now.unit;
  return unit ? { number, unit } : { number };
}

/** A short text response's text ('' when none). */
export function textOf(r: AnyQuestionResponse | null | undefined): string {
  return r && 'text' in r ? r.text : '';
}

/** A cloze stem's blanks in order, numbered as the renderer numbers them («(1) ……»): the ids to answer. */
export function clozeBlanks(stem: LrnDoc): { id: string; n: number }[] {
  return lrnDocBlanks(stem).map((id, i) => ({ id, n: i + 1 }));
}

/** One blank's text ('' when none). */
export function blankOf(r: AnyQuestionResponse | null | undefined, id: string): string {
  return r && 'blanks' in r ? r.blanks[id] ?? '' : '';
}

/** A cloze response with one blank changed (the others kept). */
export function setBlank(r: AnyQuestionResponse | null | undefined, id: string, text: string): AnyQuestionResponse {
  const now = r && 'blanks' in r ? r.blanks : {};
  return { blanks: { ...now, [id]: text } };
}

/** The option place chosen for a matching prompt ('' when none). */
export function pairOf(r: AnyQuestionResponse | null | undefined, prompt: string): string {
  return r && 'pairs' in r ? r.pairs[prompt] ?? '' : '';
}

/** A matching response with one prompt's option changed ('' clears it). */
export function setPair(r: AnyQuestionResponse | null | undefined, prompt: string, choice: string): AnyQuestionResponse {
  const next: Record<string, string> = { ...(r && 'pairs' in r ? r.pairs : {}) };
  if (choice) next[prompt] = choice;
  else delete next[prompt];
  return { pairs: next };
}

/* ------------------------------------------------------------------ P3: ordering */

/** The order shown: the response's when it holds every item (by place), else the items as shown. */
export function currentOrder(places: readonly string[], r: AnyQuestionResponse | null | undefined): string[] {
  if (r && 'order' in r && r.order.length === places.length && new Set(r.order).size === places.length && r.order.every((c) => places.includes(c))) {
    return [...r.order];
  }
  return [...places];
}

/** `list` with the entry at `index` moved by `step` places (−1 up, +1 down); unchanged (a copy) when it cannot move. */
export function moveItem<T>(list: readonly T[], index: number, step: number): T[] {
  const out = [...list];
  const to = index + step;
  if (!step || index < 0 || index >= out.length || to < 0 || to >= out.length) return out;
  const [x] = out.splice(index, 1);
  out.splice(to, 0, x as T);
  return out;
}

/* ------------------------------------------------------------------ P3: the essay (text ⇄ document) */

type EssayTok = { k: 'text'; s: string } | { k: 'nl' } | { k: 'math'; latex: string } | { k: 'block'; latex: string };

/** Where the formula opened before `from` closes (`$` on the same line, `$$` anywhere); −1 = never. `\$` is skipped. */
function closeAt(s: string, from: number, block: boolean): number {
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '$') {
      i++;
      continue;
    }
    if (!block && c === '\n') return -1;
    if (c === '$' && (!block || s[i + 1] === '$')) return i;
  }
  return -1;
}

function essayTokens(src: string): EssayTok[] {
  const out: EssayTok[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ k: 'text', s: buf });
    buf = '';
  };
  for (let i = 0; i < src.length;) {
    const c = src[i]!;
    if (c === '\\' && src[i + 1] === '$') {
      buf += '$';
      i += 2;
    } else if (c === '\n') {
      flush();
      out.push({ k: 'nl' });
      i++;
    } else if (c === '$') {
      const block = src[i + 1] === '$';
      const open = block ? 2 : 1;
      const end = closeAt(src, i + open, block);
      const latex = end > 0 ? src.slice(i + open, end).trim() : '';
      if (latex) {
        flush();
        out.push({ k: block ? 'block' : 'math', latex });
        i = end + open;
      } else {
        buf += block ? '$$' : '$';
        i += open;
      }
    } else {
      buf += c;
      i++;
    }
  }
  flush();
  return out;
}

/** `\ce{…}` alone (its braces balanced to the end) → the chemistry inside; else null. */
function chemOf(latex: string): string | null {
  if (!latex.startsWith('\\ce{') || !latex.endsWith('}')) return null;
  let depth = 0;
  for (let i = 3; i < latex.length; i++) {
    if (latex[i] === '{') depth++;
    else if (latex[i] === '}' && --depth === 0) return i === latex.length - 1 && i > 4 ? latex.slice(4, i) : null;
  }
  return null;
}

/**
 * An essay as typed → its document (the API's `{doc}`): paragraphs split on blank lines, a single line break → a
 * hardBreak, `$…$` (one line) → inlineMath (`$\ce{…}$` → chem), `$$…$$` → blockMath, `\$` → a literal «$»; lines and
 * the whole trimmed. Only paragraph / text / hardBreak / inlineMath / chem / blockMath (checkLrnDoc 'essay'). null =
 * nothing written. An unclosed `$` stays text.
 */
export function textToEssayDoc(text: string): LrnDoc | null {
  const src = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).join('\n').trim();
  if (!src) return null;
  const blocks: LrnBlock[] = [];
  let cur: LrnInline[] = [];
  let nl = 0;
  const endParagraph = () => {
    while (cur[0]?.type === 'hardBreak') cur.shift();
    while (cur.at(-1)?.type === 'hardBreak') cur.pop();
    const first = cur[0];
    if (first?.type === 'text') first.text = first.text.trimStart();
    const last = cur.at(-1);
    if (last?.type === 'text') last.text = last.text.trimEnd();
    cur = cur.filter((n) => n.type !== 'text' || n.text !== '');
    if (cur.length) blocks.push({ type: 'paragraph', content: cur });
    cur = [];
  };
  const put = (n: LrnInline) => {
    if (nl >= 2) endParagraph();
    else if (nl === 1 && cur.length) cur.push({ type: 'hardBreak' });
    nl = 0;
    const last = cur.at(-1);
    if (n.type === 'text' && last?.type === 'text') last.text += n.text;
    else cur.push(n);
  };
  for (const t of essayTokens(src)) {
    if (t.k === 'nl') nl++;
    else if (t.k === 'text') put({ type: 'text', text: t.s });
    else if (t.k === 'math') {
      const ce = chemOf(t.latex);
      put(ce !== null ? { type: 'chem', attrs: { ce } } : { type: 'inlineMath', attrs: { latex: t.latex } });
    } else {
      endParagraph();
      nl = 0;
      blocks.push({ type: 'blockMath', attrs: { latex: t.latex } });
    }
  }
  endParagraph();
  return blocks.length ? { type: 'doc', schemaVersion: 1, content: blocks } : null;
}

/** An essay document → the text that writes it (textToEssayDoc's inverse: a resume fills the box with it). */
export function essayText(doc: LrnDoc | null | undefined): string {
  if (!doc || !Array.isArray(doc.content)) return '';
  const inline = (c: LrnInline[] | undefined): string => (c ?? []).map((n) => {
    switch (n.type) {
      case 'text': return n.text.replace(/\$/g, '\\$');
      case 'hardBreak': return '\n';
      case 'inlineMath': return `$${n.attrs.latex}$`;
      case 'chem': return `$\\ce{${n.attrs.ce}}$`;
      default: return '';
    }
  }).join('');
  const block = (b: LrnBlock): string => {
    switch (b.type) {
      case 'paragraph': case 'heading': return inline(b.content);
      case 'blockMath': return `$$${b.attrs.latex}$$`;
      case 'chemBlock': return `$$\\ce{${b.attrs.ce}}$$`;
      case 'bulletList': case 'orderedList': return b.content.map((li) => li.content.map(block).join('\n')).join('\n');
      case 'blockquote': case 'callout': return b.content.map(block).join('\n');
      default: return '';
    }
  };
  return doc.content.map(block).filter((s) => s !== '').join('\n\n');
}

const utf8 = new TextEncoder();

/** The bytes an essay's response takes (`{doc}` as JSON, UTF-8: the API's limit is QUIZ_LIMITS.essayMaxBytes). */
export function essayBytes(doc: LrnDoc | null | undefined): number {
  return doc ? utf8.encode(JSON.stringify({ doc })).length : 0;
}

/** Why an essay's document cannot be sent (`too_large`; `invalid` = a formula over its limit…), or null when it can. */
export function essayProblem(doc: LrnDoc | null | undefined): 'too_large' | 'invalid' | null {
  if (!doc) return null;
  if (essayBytes(doc) > QUIZ_LIMITS.essayMaxBytes) return 'too_large';
  const c = checkLrnDoc(doc, 'essay');
  if (!c.ok) return c.issues.some((i) => i.code === 'too_large') ? 'too_large' : 'invalid';
  return lrnEssayDocOk(c.doc) ? null : 'invalid';
}

/* ------------------------------------------------------------------ P3: the review */

/** Is one blank's text one of its accepted texts (the API's rule: normalizeAnswerText, same mode)? */
export function blankRight(given: string | null | undefined, key: { texts: readonly string[]; match: TextMatchMode } | undefined): boolean {
  if (!key) return false;
  const g = normalizeAnswerText(given ?? '', key.match);
  return !!g && key.texts.some((t) => normalizeAnswerText(t, key.match) === g);
}

/** A relative tolerance (0.05) as the percent shown («5»), without float noise. */
export function tolerancePct(tolerance: number): number {
  return Math.round(tolerance * 100 * 1e6) / 1e6;
}

/** A numeric key as the review shows it: «9.8 ± 0.1», a relative tolerance «9.8 ± 5%», none «9.8» (`fmt` = the reader's numerals). */
export function numericKeyText(k: NumericKey, fmt: (n: number) => string = String): string {
  if (!(k.tolerance > 0)) return fmt(k.value);
  return `${fmt(k.value)} ± ${k.mode === 'rel' ? `${fmt(tolerancePct(k.tolerance))}%` : fmt(k.tolerance)}`;
}
