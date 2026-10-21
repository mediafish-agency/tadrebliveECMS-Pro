/**
 * OWNER: L-W2. The quiz builder's pure rules (quiz-model.spec.ts; docs/PHASE9-LMS-PLAN.md §8.3): the availability
 * window typed as Cairo date + time ⇄ the instants the API keeps (with Cairo's offset of that day: Egypt keeps summer
 * time), the settings form ⇄ QuizSettings (allowBack only with one-per-page; explanations only with the full review),
 * the items ⇄ LrnQuizItemInput.
 */
import { QUIZ_LIMITS, type LrnQuizItemDto, type LrnQuizItemInput, type QuizSettings, type ReviewMode, type ScorePolicy } from '@ecms/shared';

const CAIRO = 'Africa/Cairo';

/** An instant's Cairo date and time ('YYYY-MM-DD', 'HH:mm'). */
export function cairoParts(iso: string): { date: string; time: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: CAIRO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: `${parts['year']}-${parts['month']}-${parts['day']}`, time: `${parts['hour']}:${parts['minute']}` };
}

/** Cairo's UTC offset at an instant, as '+02:00' / '+03:00'. */
function cairoOffset(at: Date): string {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: CAIRO, timeZoneName: 'longOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+02:00';
  const m = /GMT([+-]\d{2}):?(\d{2})?/.exec(name);
  return m ? `${m[1]}:${m[2] ?? '00'}` : '+02:00';
}

/** A Cairo date + time as an ISO instant with the offset Cairo had then. */
export function cairoIso(date: string, time: string): string {
  const local = `${date}T${time.length === 5 ? `${time}:00` : time}`;
  let offset = cairoOffset(new Date(`${local}+02:00`));
  // the guess may sit on the other side of a summer-time switch: settle on the offset that maps back to the same wall time
  const again = cairoOffset(new Date(`${local}${offset}`));
  if (again !== offset) offset = again;
  return `${local}${offset}`;
}

export interface SettingsForm {
  /** minutes; null = no limit */
  timeMin: number | null;
  fromDate: string | null;
  fromTime: string;
  untilDate: string | null;
  untilTime: string;
  attempts: number;
  scorePolicy: ScorePolicy;
  shuffleItems: boolean;
  shuffleChoices: boolean;
  onePerPage: boolean;
  allowBack: boolean;
  review: ReviewMode;
  showExplanations: boolean;
  passPct: number | null;
  graceSec: number;
}

export function settingsForm(s: QuizSettings): SettingsForm {
  const from = s.availableFrom ? cairoParts(s.availableFrom) : null;
  const until = s.availableUntil ? cairoParts(s.availableUntil) : null;
  return {
    timeMin: s.timeLimitSec === null ? null : Math.round(s.timeLimitSec / 60), fromDate: from?.date ?? null, fromTime: from?.time ?? '00:00',
    untilDate: until?.date ?? null, untilTime: until?.time ?? '23:59', attempts: s.attempts, scorePolicy: s.scorePolicy, shuffleItems: s.shuffleItems,
    shuffleChoices: s.shuffleChoices, onePerPage: s.onePerPage, allowBack: s.allowBack, review: s.review, showExplanations: s.showExplanations,
    passPct: s.passPct, graceSec: s.graceSec,
  };
}

/** The settings the API takes (P2's antiCheat / watermark are left to the stored values). */
export function settingsWrite(f: SettingsForm): Partial<QuizSettings> {
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(n)));
  return {
    timeLimitSec: f.timeMin === null || !f.timeMin ? null : clamp(f.timeMin * 60, QUIZ_LIMITS.timeLimitMinSec, QUIZ_LIMITS.timeLimitMaxSec),
    availableFrom: f.fromDate ? cairoIso(f.fromDate, f.fromTime || '00:00') : null,
    availableUntil: f.untilDate ? cairoIso(f.untilDate, f.untilTime || '23:59') : null,
    attempts: clamp(f.attempts || 1, 1, QUIZ_LIMITS.attemptsMax), scorePolicy: f.scorePolicy, shuffleItems: f.shuffleItems, shuffleChoices: f.shuffleChoices,
    onePerPage: f.onePerPage, allowBack: f.onePerPage ? f.allowBack : true, review: f.review,
    showExplanations: f.review === 'full_after_close' ? f.showExplanations : false,
    passPct: f.passPct === null || !f.passPct ? null : clamp(f.passPct, 1, 100), graceSec: clamp(f.graceSec, 0, 300),
  };
}

/** Why the settings cannot be saved (the window's order). */
export function settingsProblem(f: SettingsForm): 'window_order' | null {
  const w = settingsWrite(f);
  return w.availableFrom && w.availableUntil && new Date(w.availableFrom) >= new Date(w.availableUntil) ? 'window_order' : null;
}

/** The items as the API takes them back. */
export function itemsInput(items: readonly LrnQuizItemDto[]): LrnQuizItemInput[] {
  return items.map((it) => (it.kind === 'question'
    ? { kind: 'question', questionId: it.questionId, points: it.points }
    : { kind: 'pool', pool: it.pool, points: it.points }));
}

/** Questions a quiz draws (a pool counts its `count`). */
export const itemCount = (items: readonly LrnQuizItemDto[]): number => items.reduce((n, it) => n + (it.kind === 'pool' ? it.pool.count : 1), 0);

/** A pool that cannot be filled (fewer active candidates than its count): publish refuses it (learn_pool_too_small). */
export const poolShort = (it: LrnQuizItemDto): boolean => it.kind === 'pool' && it.candidates < it.pool.count;
