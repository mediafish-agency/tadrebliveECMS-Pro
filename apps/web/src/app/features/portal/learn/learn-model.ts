import type { AttemptItemView, LearnCoursesResponse, LearnLessonItem, LrnLessonKind, QuestionResponse, QuestionType } from '@ecms/shared';

/**
 * OWNER: L-W3. The learner pages' pure helpers (learn-model.spec.ts): durations, the YouTube watch ranges, the quiz
 * taker's clock and answers.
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

/** A response counts as an answer (an empty multi-choice set does not). */
export function isAnswered(r: QuestionResponse | null | undefined): boolean {
  if (!r) return false;
  if ('choices' in r) return r.choices.length > 0;
  return true;
}

/** The response after a tap on a choice (true / false: `value`; one answer: that choice; several: toggled). */
export function tapChoice(type: QuestionType, current: QuestionResponse | null, choice: string | boolean): QuestionResponse | null {
  if (type === 'true_false') return typeof choice === 'boolean' ? { value: choice } : current;
  if (typeof choice !== 'string') return current;
  if (type === 'mcq_single') return { choice };
  const now = current && 'choices' in current ? current.choices : [];
  const next = now.includes(choice) ? now.filter((c) => c !== choice) : [...now, choice];
  return next.length ? { choices: next } : null;
}

/** Whether a choice is picked in a response. */
export function isPicked(r: QuestionResponse | null | undefined, choice: string | boolean): boolean {
  if (!r) return false;
  if ('value' in r) return r.value === choice;
  if ('choice' in r) return r.choice === choice;
  return typeof choice === 'string' && r.choices.includes(choice);
}

/** The item numbers without an answer (the submit confirmation lists them). */
export function unanswered(items: readonly Pick<AttemptItemView, 'itemNo'>[], responses: ReadonlyMap<number, QuestionResponse | null>): number[] {
  return items.filter((it) => !isAnswered(responses.get(it.itemNo))).map((it) => it.itemNo);
}
