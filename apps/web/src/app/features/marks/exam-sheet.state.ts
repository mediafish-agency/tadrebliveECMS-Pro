import { computed, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  toHundredths,
  type ExamPublishResponse, type ExamResultInput, type ExamResultRejectCode, type ExamSheet, type SaveExamResultsRequest,
  type SaveExamResultsResponse,
} from '@ecms/shared';
import { parseNumberText } from '../../shared/forms/number-text';
import { AUTOSAVE_MS, apiErrorCode, isTransientSaveError, retryDelay } from '@ecms/client/attendance/attendance-sheet.state';

/**
 * A score box's text → its number through parseNumberText (the attendance sheet's score boxes use it too): Arabic-Indic
 * digits and «٫» accepted; null when empty; not `ok` while unfinished («-», «.»).
 */
export function readScore(text: string): { ok: boolean; value: number | null } {
  const p = parseNumberText(text ?? '');
  return { ok: p.value !== null || p.text === '', value: p.value };
}

/** What is wrong with a score box (null = fine): not a number yet, or < 0 / over the maximum / more than 2 decimals. */
export type ScoreProblem = 'format' | 'range';

export function scoreProblem(text: string, max: number): ScoreProblem | null {
  const p = readScore(text);
  if (!p.ok) return 'format';
  if (p.value === null) return null;
  const v = p.value;
  if (v < 0 || toHundredths(v) > toHundredths(max) || Math.abs(v * 100 - Math.round(v * 100)) > 1e-6) return 'range';
  return null;
}

/** «18.5» → '18.5'; null → '' (the score box's text for a stored score). */
export const scoreText = (n: number | null | undefined): string => (n === null || n === undefined ? '' : String(n));

/** Publishing waited for the pending rows, but some could not be saved (the save failed): nothing was published. */
export class UnsavedRowsError extends Error {
  constructor(readonly count: number) {
    super('unsaved_rows');
  }
}

/** One row as the user edits it: the score box exactly as typed, «غائب», the note. */
export interface ExamDraft {
  text: string;
  absent: boolean;
  note: string;
}

/** One row as the server holds it (loaded, or acknowledged by a save). */
export interface StoredResult {
  score: number | null;
  absent: boolean;
  note: string | null;
}

/** 'invalid' = nothing left to send but some boxes hold a value that cannot be saved (fix them). */
export type ExamSaveState = 'idle' | 'dirty' | 'invalid' | 'saving' | 'saved' | 'error';

/** The exam endpoints the sheet uses (ExamsApi in the app, a fake in tests). */
export interface ExamSheetApi {
  sheet(examId: number): Observable<ExamSheet>;
  save(examId: number, body: SaveExamResultsRequest): Observable<SaveExamResultsResponse>;
  publish(examId: number): Observable<ExamPublishResponse>;
  unpublish(examId: number): Observable<ExamPublishResponse>;
}

export interface ExamSheetDeps {
  api: ExamSheetApi;
  /** a save failed and will not be retried automatically (permanent error, or the sheet was closed) */
  onSaveFailed?: (error: unknown) => void;
  /** who is signed in; rows are never sent once this differs from the user who loaded the sheet */
  currentUser?: () => unknown;
  /** a save left some rows out (`rejected`, the rest was saved): tell the user once */
  onRejected?: (rejected: readonly { studentId: number; code: ExamResultRejectCode }[]) => void;
}

const draftOf = (r: StoredResult): ExamDraft => ({ text: scoreText(r.score), absent: r.absent, note: r.note ?? '' });
const sameDraft = (a: ExamDraft | undefined, b: ExamDraft | undefined): boolean =>
  !!a && !!b && a.text === b.text && a.absent === b.absent && a.note === b.note;
/** The draft says what the server holds (by value: «١٥» is 15, a note's outer spaces do not count). */
function matches(d: ExamDraft | undefined, r: StoredResult | undefined): boolean {
  if (!d || !r) return false;
  const p = readScore(d.text);
  const score = d.absent || !p.ok ? null : p.value;
  return p.ok && score === r.score && d.absent === r.absent && (d.note.trim() || null) === r.note;
}

/**
 * State of one exam sheet (`/m/exam/:id`): a draft per student (score text, «غائب», note), dirty tracking and a debounced
 * (1 s) autosave of the changed rows only (PUT API.exams.results), so another device's rows are never overwritten.
 * Same rules as the attendance sheet: transient failures (0 / 408 / 429 / 5xx) retry with back-off, a permanent one stops
 * and is reported once; `dispose()` sends what is pending once and stops every timer. A box the server could never take
 * (not a number, out of range) is flagged on its row and not sent until it is fixed.
 */
export class ExamSheetState {
  readonly examId = signal<number | null>(null);
  readonly sheet = signal<ExamSheet | null>(null);
  readonly loading = signal(false);
  readonly loadError = signal<unknown>(null);

  readonly drafts = signal<Readonly<Record<number, ExamDraft>>>({});
  readonly stored = signal<Readonly<Record<number, StoredResult>>>({});
  readonly dirty = signal<ReadonlySet<number>>(new Set());
  readonly saving = signal(false);
  readonly saveError = signal<unknown>(null);
  readonly savedOnce = signal(false);
  readonly retrying = signal(false);
  /** rows the server did not save (SaveExamResultsResponse.rejected), until they are edited again */
  readonly rejected = signal<ReadonlyMap<number, ExamResultRejectCode>>(new Map());
  readonly publishing = signal(false);

  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private halted = false;
  private disposed = false;
  private owner: unknown = undefined;
  private inFlight: Promise<void> | null = null;
  /** the latest load (an older answer is ignored) */
  private loadSeq = 0;
  /** bumped on every edit and acknowledged save; `touchedAt` = when each row last changed here */
  private changeSeq = 0;
  private touchedAt = new Map<number, number>();

  readonly rows = computed(() => this.sheet()?.rows ?? []);
  readonly maxScore = computed(() => this.sheet()?.exam.maxScore ?? 0);
  readonly published = computed(() => !!this.sheet()?.exam.publishedAt);
  /** each row's client-side problem (only rows with one) */
  readonly problems = computed<ReadonlyMap<number, ScoreProblem>>(() => {
    const max = this.maxScore();
    const out = new Map<number, ScoreProblem>();
    for (const [id, d] of Object.entries(this.drafts())) {
      const p = d.absent ? null : scoreProblem(d.text, max);
      if (p) out.set(Number(id), p);
    }
    return out;
  });
  /** changed rows that can be sent */
  readonly pending = computed(() => [...this.dirty()].filter((id) => !this.problems().has(id)));
  readonly dirtyCount = computed(() => this.dirty().size);
  /** scored / absent / not entered yet, and the average of the scores as a percentage of the maximum (live) */
  readonly summary = computed(() => {
    const d = this.drafts();
    const max = this.maxScore();
    let scored = 0;
    let absent = 0;
    let sum = 0;
    for (const r of this.rows()) {
      const x = d[r.studentId];
      if (x?.absent) absent++;
      else if (x && !this.problems().has(r.studentId)) {
        const p = readScore(x.text);
        if (p.ok && p.value !== null) {
          scored++;
          sum += p.value;
        }
      }
    }
    const total = this.rows().length;
    const average = scored && max > 0 ? Math.floor((sum * 1000) / (scored * max)) / 10 : null;
    return { total, scored, absent, empty: total - scored - absent, average };
  });
  /** the stored score of every row whose box is not being edited: what a WhatsApp result may say */
  readonly savedScores = computed<ReadonlyMap<number, number>>(() => {
    const s = this.stored();
    const dirty = this.dirty();
    const out = new Map<number, number>();
    for (const [id, r] of Object.entries(s)) if (r.score !== null && !dirty.has(Number(id))) out.set(Number(id), r.score);
    return out;
  });
  readonly state = computed<ExamSaveState>(() => {
    if (this.saving()) return 'saving';
    if (this.saveError() && this.retrying()) return 'error';
    if (this.pending().length) return 'dirty';
    if (this.dirty().size) return 'invalid';
    return this.savedOnce() ? 'saved' : 'idle';
  });

  constructor(private readonly deps: ExamSheetDeps) {}

  /**
   * Load (or reload) the sheet. Reloading the same exam keeps the rows being edited (their drafts stay dirty) and the
   * rows edited or saved here while the request was out (its answer may predate them), and takes everything else from
   * the server: the header (maximum, date, title after an edit), the roster, the stored results.
   */
  load(examId: number): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const previous = this.examId();
    if (previous !== null && previous !== examId) {
      this.flush(previous);
      this.clearTimer();
      this.savedOnce.set(false);
      this.saveError.set(null);
      this.retrying.set(false);
      this.halted = false;
      this.attempt = 0;
      this.sheet.set(null);
      this.drafts.set({});
      this.stored.set({});
      this.dirty.set(new Set());
      this.rejected.set(new Map());
      this.touchedAt.clear();
    }
    this.owner = this.deps.currentUser?.();
    this.examId.set(examId);
    this.loading.set(true);
    this.loadError.set(null);
    const seq = ++this.loadSeq;
    const since = this.changeSeq;
    return new Promise((resolve) => {
      this.deps.api.sheet(examId).subscribe({
        next: (sheet) => {
          if (this.examId() !== examId || seq !== this.loadSeq) return resolve();
          const changedHere = (id: number) => (this.touchedAt.get(id) ?? 0) > since;
          const known = this.stored();
          const stored: Record<number, StoredResult> = {};
          for (const r of sheet.rows) {
            stored[r.studentId] = changedHere(r.studentId) && known[r.studentId] ? known[r.studentId]! : { score: r.score, absent: r.absent, note: r.note };
          }
          const dirty = this.dirty();
          const current = this.drafts();
          const drafts: Record<number, ExamDraft> = {};
          for (const r of sheet.rows) {
            const keep = (dirty.has(r.studentId) || changedHere(r.studentId)) && current[r.studentId];
            drafts[r.studentId] = keep ? current[r.studentId]! : draftOf(stored[r.studentId]!);
          }
          this.sheet.set(sheet);
          this.stored.set(stored);
          this.drafts.set(drafts);
          this.dirty.set(new Set([...dirty].filter((id) => id in drafts)));
          this.loading.set(false);
          resolve();
        },
        error: (e) => {
          if (this.examId() === examId && seq === this.loadSeq) {
            this.loadError.set(e);
            this.loading.set(false);
          }
          resolve();
        },
      });
    });
  }

  draft(studentId: number): ExamDraft {
    return this.drafts()[studentId] ?? { text: '', absent: false, note: '' };
  }

  /**
   * The score box changed: its text is cleaned by parseNumberText («١٨٫٥» → «18.5», letters dropped) and a score makes
   * the row present again (absent rows carry no score).
   */
  setScore(studentId: number, raw: string) {
    const text = parseNumberText(raw ?? '').text;
    const d = this.draft(studentId);
    this.edit(studentId, { ...d, text, absent: text.trim() ? false : d.absent });
  }

  /** Leaving a score box: a valid score is shown the way it is stored («08» → «8», «7.» → «7»); an invalid one stays. */
  normalizeScore(studentId: number) {
    const d = this.drafts()[studentId];
    // a row the server refused keeps its text and its reason until the user edits it
    if (!d || d.absent || this.rejected().has(studentId)) return;
    const p = readScore(d.text);
    if (p.ok && p.value !== null && scoreText(p.value) !== d.text && !this.problems().has(studentId)) this.edit(studentId, { ...d, text: scoreText(p.value) });
  }

  /** «غائب» on: the score is cleared (the API refuses absent with a score); off: the row is just not absent. */
  setAbsent(studentId: number, absent: boolean) {
    const d = this.draft(studentId);
    this.edit(studentId, { ...d, absent, text: absent ? '' : d.text });
  }

  setNote(studentId: number, note: string) {
    this.edit(studentId, { ...this.draft(studentId), note });
  }

  private edit(studentId: number, next: ExamDraft) {
    if (this.disposed || !this.rows().some((r) => r.studentId === studentId)) return;
    if (sameDraft(this.drafts()[studentId], next)) return;
    this.drafts.update((d) => ({ ...d, [studentId]: next }));
    this.touchedAt.set(studentId, ++this.changeSeq);
    // typed back to what the server holds: nothing to send for this row
    const back = matches(next, this.stored()[studentId]);
    this.dirty.update((set) => {
      const out = new Set(set);
      if (back) out.delete(studentId);
      else out.add(studentId);
      return out;
    });
    if (this.rejected().has(studentId)) {
      this.rejected.update((m) => {
        const out = new Map(m);
        out.delete(studentId);
        return out;
      });
    }
    this.saveError.set(null);
    this.retrying.set(false);
    this.halted = false;
    this.attempt = 0;
    this.schedule(AUTOSAVE_MS);
  }

  /** Save now (also the «حفظ الآن» / retry buttons). */
  saveNow() {
    if (this.disposed) return;
    this.clearTimer();
    this.halted = false;
    this.attempt = 0;
    this.save();
  }

  /**
   * Resolves once no save is in flight and nothing sendable is waiting (used before publishing): rows typed while a save
   * was out go in the next one, and so on. Stops at the first failed save (its rows stay pending: the caller sees them)
   * or when nothing could be sent (signed out, page gone).
   */
  async settle(): Promise<void> {
    for (;;) {
      while (this.inFlight) await this.inFlight;
      if (!this.pending().length || this.saveError() || this.disposed) return;
      this.saveNow();
      if (!this.inFlight) return;
    }
  }

  /**
   * «نشر النتائج» (true) / «إلغاء النشر» (false): pending rows are saved first, then the exam is (un)published and the
   * header follows. Rejects with the HTTP error, or with UnsavedRowsError when publishing and the pending rows could not
   * be saved (nothing is published then).
   */
  async setPublished(publish: boolean): Promise<void> {
    const examId = this.examId();
    if (!examId || this.disposed || this.publishing()) return;
    this.publishing.set(true);
    try {
      await this.settle();
      if (publish && this.pending().length) throw new UnsavedRowsError(this.pending().length);
      const r = await firstValueFrom(publish ? this.deps.api.publish(examId) : this.deps.api.unpublish(examId));
      const sheet = this.sheet();
      if (sheet && this.examId() === examId) this.sheet.set({ ...sheet, exam: { ...sheet.exam, publishedAt: r.publishedAt, publishedBy: r.publishedBy } });
    } finally {
      this.publishing.set(false);
    }
  }

  /** The page is going away (navigation, sign-out): send pending rows once, then never touch the network again. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimer();
    this.retrying.set(false);
    if (!this.saving() && !this.halted) this.flush(this.examId());
  }

  private schedule(delay: number) {
    this.clearTimer();
    if (this.disposed) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save();
    }, delay);
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private ownerChanged(): boolean {
    return !!this.deps.currentUser && this.deps.currentUser() !== this.owner;
  }

  private flush(examId: number | null) {
    if (!examId || !this.pending().length || this.saving() || this.ownerChanged()) return;
    this.send(examId, true);
  }

  private save() {
    if (this.disposed) return;
    const examId = this.examId();
    if (!examId || !this.pending().length) return;
    if (this.ownerChanged()) {
      this.clearTimer();
      this.retrying.set(false);
      return;
    }
    if (this.saving()) {
      this.schedule(AUTOSAVE_MS);
      return;
    }
    this.send(examId, false);
  }

  private send(examId: number, final: boolean) {
    const ids = this.pending();
    const drafts = this.drafts();
    const sent = new Map(ids.map((id) => [id, drafts[id]!]));
    const results: ExamResultInput[] = ids.map((id) => {
      const d = drafts[id]!;
      const p = readScore(d.text);
      return { studentId: id, score: d.absent || !p.ok ? null : p.value, absent: d.absent, note: d.note.trim() || null };
    });
    this.saving.set(true);
    this.saveError.set(null);
    this.retrying.set(false);
    let answered!: () => void;
    const inFlight = new Promise<void>((resolve) => (answered = resolve));
    this.inFlight = inFlight;
    const done = () => {
      if (this.inFlight === inFlight) this.inFlight = null;
      answered();
    };
    this.deps.api.save(examId, { results }).subscribe({
      next: (res) => {
        this.saving.set(false);
        if (this.examId() !== examId) return done();
        this.savedOnce.set(true);
        this.attempt = 0;
        const refused = new Map((res?.rejected ?? []).map((r) => [r.studentId, r.code]));
        const stored = { ...this.stored() };
        for (const r of results) {
          if (refused.has(r.studentId)) continue;
          stored[r.studentId] = { score: r.score, absent: r.absent, note: r.note ?? null };
          this.touchedAt.set(r.studentId, ++this.changeSeq);
        }
        this.stored.set(stored);
        if (refused.size) this.rejected.update((m) => new Map([...m, ...refused]));
        // a saved row is done when its box still says what is stored now (it may have been typed back meanwhile: then the
        // stored value is the one just sent, and the box must be sent again); a refused row is done unless edited since
        const current = this.drafts();
        const dirty = new Set(this.dirty());
        for (const r of results) {
          const id = r.studentId;
          if (refused.has(id) ? sameDraft(current[id], sent.get(id)) : matches(current[id], stored[id])) dirty.delete(id);
          else dirty.add(id);
        }
        this.dirty.set(dirty);
        const sheet = this.sheet();
        if (sheet && typeof res?.maxScore === 'number' && res.maxScore !== sheet.exam.maxScore) {
          this.sheet.set({ ...sheet, exam: { ...sheet.exam, maxScore: res.maxScore } });
        }
        done();
        if (refused.size) this.deps.onRejected?.(res.rejected);
        if (!this.pending().length || final) return;
        if (this.disposed) this.flush(examId);
        else this.schedule(AUTOSAVE_MS);
      },
      error: (e) => {
        this.saving.set(false);
        done();
        if (this.examId() !== examId) {
          this.deps.onSaveFailed?.(e);
          return;
        }
        this.saveError.set(e);
        if (!final && !this.disposed && isTransientSaveError(e) && apiErrorCode(e) !== 'exam_not_found') {
          this.attempt++;
          this.retrying.set(true);
          this.schedule(retryDelay(this.attempt));
          return;
        }
        this.halted = true;
        this.clearTimer();
        this.deps.onSaveFailed?.(e);
      },
    });
  }
}
