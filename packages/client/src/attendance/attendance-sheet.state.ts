import { computed, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  MARK_FIELDS, normalizeScanText, toLatinDigits,
  type AttendanceMark, type AttendanceSheet, type AttendanceSheetRow, type AttendanceStatus, type AttendanceWriteMode, type GuestWarningCode,
  type KeptMark, type MarkField, type MarkRejectCode, type MarkRejected, type MarkValue, type RejectedMark, type RejectedMarkCode,
  type SaveAttendanceRequest, type SaveAttendanceResponse, type SavedSessionMarks, type SessionLessonRequest, type SessionLessonResponse,
  type SessionMarksSettings,
} from '@ecms/shared';

export const STATUS_ORDER: readonly AttendanceStatus[] = ['present', 'late', 'excused', 'absent'] as const;
export const AUTOSAVE_MS = 1000;
/** first automatic retry after a transient failure; doubles up to RETRY_MAX_MS */
export const RETRY_MS = 5000;
export const RETRY_MAX_MS = 30_000;

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface ScanResult {
  row: AttendanceSheetRow;
  status: AttendanceStatus;
  /** the student was already marked with this status */
  repeated: boolean;
}

/** The two attendance endpoints the sheet uses (AttendanceApi in the app, a fake in tests). */
export interface AttendanceSheetApi {
  sheet(sessionId: number): Observable<AttendanceSheet>;
  save(sessionId: number, body: SaveAttendanceRequest): Observable<SaveAttendanceResponse>;
  /** DELETE a guest's mark (204, also when there is none) */
  removeGuest(sessionId: number, studentId: number): Observable<unknown>;
  /** PATCH the session's lesson number / title */
  setLesson(sessionId: number, body: SessionLessonRequest): Observable<SessionLessonResponse>;
}

/** What a row shows: its own mark, or «حضر في مجموعة أخرى» when the lesson was attended in another group. */
export type DisplayStatus = AttendanceStatus | 'covered';

/** A row's session marks «التسميع» / «الواجب» (score and the maximum copied onto it; null = no mark). */
export type RowMarks = Omit<SavedSessionMarks, 'studentId'>;
const NO_MARKS: RowMarks = { recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null };
const SCORE: Record<MarkField, 'recitationScore' | 'homeworkScore'> = { recitation: 'recitationScore', homework: 'homeworkScore' };
const MAX: Record<MarkField, 'recitationMax' | 'homeworkMax'> = { recitation: 'recitationMax', homework: 'homeworkMax' };
/** Settings when the sheet carries none (an older API): no boxes. */
const NO_MARK_SETTINGS: SessionMarksSettings = { recitation: { enabled: false, max: 10 }, homework: { enabled: false, max: 10 } };

/** The dirty key of one score box: `${studentId}:${field}`. */
export const scoreKey = (studentId: number, field: MarkField): string => `${studentId}:${field}`;
const parseScoreKey = (key: string): [number, MarkField] => {
  const [id, field] = key.split(':');
  return [Number(id), field as MarkField];
};
const rowMarks = (r: Partial<RowMarks>): RowMarks => ({
  recitationScore: r.recitationScore ?? null, recitationMax: r.recitationMax ?? null, homeworkScore: r.homeworkScore ?? null, homeworkMax: r.homeworkMax ?? null,
});
/** Statuses whose rows hold marks (the API clears them on any other). */
export const MARKED_STATUSES: ReadonlySet<AttendanceStatus> = new Set(['present', 'late']);

/**
 * The row's display status: the own present / late / excused mark wins; otherwise a member covered by another
 * equivalent group's session of this lesson shows as covered (also over a stored absent); otherwise the mark (absent)
 * or null (not marked yet). Same rule as the API's ecms_covered_by.
 */
export function displayStatus(row: AttendanceSheetRow, mark: AttendanceStatus | null | undefined): DisplayStatus | null {
  if (mark && mark !== 'absent') return mark;
  if (row.coveredBy && !row.guest) return 'covered';
  return mark ?? null;
}

export interface AttendanceSheetDeps {
  api: AttendanceSheetApi;
  /** a save failed and will not be retried automatically (permanent error, or the sheet was closed) */
  onSaveFailed?: (error: unknown) => void;
  /** who is signed in (null when signed out); marks are never sent once this differs from the user who loaded the sheet */
  currentUser?: () => unknown;
  /** a save left some marks out (`rejected`, the rest was saved): tell the user once, with the rows concerned */
  onRejected?: (rejected: readonly RejectedMark[], rows: readonly AttendanceSheetRow[]) => void;
  /** a save refused some scores (`marksRejected`; the statuses were saved): tell the user once */
  onMarksRejected?: (rejected: readonly MarkRejected[], rows: readonly AttendanceSheetRow[]) => void;
  /**
   * A save kept marks another device wrote since the sheet was loaded (`kept`: a check-in at the reception, an excuse…)
   * instead of what this sheet sent: the rows now show the stored status. Called with the rows whose status changed.
   */
  onKept?: (kept: readonly KeptMark[], rows: readonly AttendanceSheetRow[]) => void;
}

/** HTTP status of an HttpErrorResponse-like error, null for anything else. */
export function httpStatus(e: unknown): number | null {
  const s = (e as { status?: unknown } | null | undefined)?.status;
  return typeof s === 'number' ? s : null;
}

/** API error code ({code} body of an ApiError), if any. */
export function apiErrorCode(e: unknown): string | null {
  const body = (e as { error?: { code?: unknown } } | null | undefined)?.error;
  return typeof body?.code === 'string' ? body.code : null;
}

/**
 * Worth retrying on its own: no connection (0), timeout (408), rate limit (429) or a server error (5xx).
 * Any other 4xx (cancelled session 409, forbidden, validation, signed out…) fails the same way every time.
 */
export function isTransientSaveError(e: unknown): boolean {
  const s = httpStatus(e);
  if (s === null) return false;
  return s === 0 || s === 408 || s === 429 || s >= 500;
}

/** Delay before automatic retry number `attempt` (1-based): 5 s, 10 s, 20 s, then every 30 s. */
export function retryDelay(attempt: number): number {
  return Math.min(RETRY_MS * 2 ** Math.max(0, attempt - 1), RETRY_MAX_MS);
}

/**
 * State of one attendance sheet: marks per student, dirty tracking and a debounced (1 s) batched autosave of the rows
 * changed here (PUT /api/sessions/:id/attendance): never a row only loaded, whose status another device may have
 * changed since.
 *
 * Every mark sent says how it may be written (AttendanceWriteMode), because the reception screen and the self check-in
 * device mark students on the same session while the sheet is open: an explicit status tap replaces (`set`); a scan,
 * an added guest or a score typed on an unmarked row is a check-in (`checkIn`: never over a stored present / late /
 * excused mark); «الباقون غائبون» only fills rows nobody marked (`ifUnmarked`); «الكل حاضر» checks unmarked rows in and
 * sets absent ones. A row sent for its scores only never changes its stored status (`ifUnmarked`). Marks the server kept
 * instead come back in `kept` and the rows take them. The note is never sent (omitted = the stored note is kept).
 *
 * Autosave only retries transient failures (with back-off). A permanent failure stops it and is reported through
 * `onSaveFailed`; the next mark or «حفظ الآن» tries again. `dispose()` (page destroyed, which includes logout)
 * stops every timer for good after sending pending marks once.
 */
export class AttendanceSheetState {
  readonly sessionId = signal<number | null>(null);
  readonly sheet = signal<AttendanceSheet | null>(null);
  readonly loading = signal(false);
  readonly loadError = signal<unknown>(null);

  readonly marks = signal<Readonly<Record<number, AttendanceStatus | null>>>({});
  readonly dirty = signal<ReadonlySet<number>>(new Set());
  readonly saving = signal(false);
  readonly saveError = signal<unknown>(null);
  readonly savedOnce = signal(false);
  /** an automatic retry is scheduled after a transient failure */
  readonly retrying = signal(false);
  /**
   * Students added to this sheet as guests (another group's student, confirmed in the guest dialog). Sent with every
   * save as `guestsConfirmed`: the API does not save a new non-member without it (`rejected`: guest_unconfirmed).
   */
  readonly guestsConfirmed = signal<ReadonlySet<number>>(new Set());
  /** the guest-check warnings of each guest added here (the row's guest tag shows them) */
  readonly guestWarnings = signal<ReadonlyMap<number, readonly GuestWarningCode[]>>(new Map());
  /**
   * Rows whose mark the server did not save (a member withdrawn meanwhile, a guest archived before the first save…).
   * Their mark is dropped and they take no new marks; a guest_unconfirmed row can be confirmed as a guest (addGuest).
   */
  readonly rejected = signal<ReadonlyMap<number, RejectedMarkCode>>(new Map());
  /**
   * Session marks «التسميع» / «الواجب» per student: loaded with the sheet, typed here, refreshed from each save's
   * `savedMarks` (boxes nobody is editing here take the server's values, e.g. another device's).
   */
  readonly scores = signal<Readonly<Record<number, RowMarks>>>({});
  /**
   * Score boxes changed here and not saved yet (scoreKey). A save sends ONLY these fields (omitted = keep on the server),
   * so marks typed on another device are never overwritten; a null value clears the mark.
   */
  readonly scoreDirty = signal<ReadonlySet<string>>(new Set());
  /** scores the server refused (marksRejected), by scoreKey: the box shows why until it is edited again */
  readonly scoreRejected = signal<ReadonlyMap<string, MarkRejectCode>>(new Map());

  private timer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  /** the last save failed permanently and nothing changed since: do not resend on our own */
  private halted = false;
  private disposed = false;
  private owner: unknown = undefined;
  /** students whose mark exists on the server: loaded with a status, or sent and acknowledged (not rejected) */
  private onServer = new Set<number>();
  /** the students of the save in flight, and that save (resolved when it is answered) */
  private inFlightIds = new Set<number>();
  private inFlight: Promise<void> | null = null;
  /** guests being taken off the sheet: their mark is never sent again (an autosave must not re-create it) */
  private removing = new Set<number>();
  /** how each pending status change is written (AttendanceWriteMode); the latest change of a row decides */
  private modes = new Map<number, AttendanceWriteMode>();

  readonly rows = computed(() => this.sheet()?.rows ?? []);
  /** the center's «الدرجات» settings for this sheet: which boxes show and the maximum a new mark gets */
  readonly marksSettings = computed<SessionMarksSettings>(() => this.sheet()?.session.marks ?? NO_MARK_SETTINGS);
  /** students with anything not saved yet: a status or a score */
  readonly pendingIds = computed<ReadonlySet<number>>(() => {
    const ids = new Set(this.dirty());
    for (const key of this.scoreDirty()) ids.add(parseScoreKey(key)[0]);
    return ids;
  });
  /** each row's display status (displayStatus) */
  readonly display = computed<Readonly<Record<number, DisplayStatus | null>>>(() => {
    const m = this.marks();
    return Object.fromEntries(this.rows().map((r) => [r.studentId, displayStatus(r, m[r.studentId])]));
  });
  readonly counts = computed(() => {
    const c: Record<DisplayStatus | 'unmarked', number> = { present: 0, late: 0, excused: 0, absent: 0, covered: 0, unmarked: 0 };
    const d = this.display();
    for (const r of this.rows()) c[d[r.studentId] ?? 'unmarked']++;
    return c;
  });
  readonly dirtyCount = computed(() => this.pendingIds().size);
  /**
   * Students whose absent mark is saved on the server (loaded that way, or sent and acknowledged, and not changed
   * since). A WhatsApp absence reminder is only offered for these: the API records reminders of saved absences only.
   */
  readonly savedAbsent = computed<ReadonlySet<number>>(() => {
    const m = this.marks();
    const d = this.dirty();
    const shown = this.display();
    // a covered absence is no absence: no WhatsApp absence reminder (the API refuses it too)
    return new Set(this.rows().filter((r) => m[r.studentId] === 'absent' && !d.has(r.studentId) && shown[r.studentId] !== 'covered')
      .map((r) => r.studentId));
  });
  /**
   * Students whose marks message may be sent (WhatsApp 'result' / 'result_student'): present or late on the server
   * with at least one saved score, and nothing about them waiting to be saved (the API checks the same on the saved
   * row). Their saved marks, by student.
   */
  readonly savedResults = computed<ReadonlyMap<number, { recitation: MarkValue | null; homework: MarkValue | null }>>(() => {
    const m = this.marks();
    const pending = this.pendingIds();
    const scores = this.scores();
    const out = new Map<number, { recitation: MarkValue | null; homework: MarkValue | null }>();
    for (const r of this.rows()) {
      const status = m[r.studentId];
      if (!status || !MARKED_STATUSES.has(status) || pending.has(r.studentId) || !this.onServer.has(r.studentId)) continue;
      const x = scores[r.studentId];
      const recitation = x?.recitationScore != null && x.recitationMax != null ? { score: x.recitationScore, max: x.recitationMax } : null;
      const homework = x?.homeworkScore != null && x.homeworkMax != null ? { score: x.homeworkScore, max: x.homeworkMax } : null;
      if (recitation || homework) out.set(r.studentId, { recitation, homework });
    }
    return out;
  });
  /** the session is cancelled: the server refuses attendance for it */
  readonly locked = computed(() => this.sheet()?.session.state === 'cancelled');
  /** 'error' = not saved and an automatic retry is coming; a permanent failure shows as 'dirty' (save manually) */
  readonly state = computed<SaveState>(() => {
    if (this.saving()) return 'saving';
    if (this.saveError() && this.retrying()) return 'error';
    if (this.pendingIds().size) return 'dirty';
    return this.savedOnce() ? 'saved' : 'idle';
  });

  constructor(private readonly deps: AttendanceSheetDeps) {}

  load(sessionId: number) {
    if (this.disposed) return;
    const previous = this.sessionId();
    if (previous !== null && previous !== sessionId) {
      // switching sheets: pending marks belong to the previous session, send them there (once) — then forget that
      // sheet, so nothing scanned before the new one arrives is marked on the old roster and sent to the new session
      this.flush(previous);
      this.resetSaveState();
      this.sheet.set(null);
      this.marks.set({});
      this.dirty.set(new Set());
      this.scores.set({});
      this.scoreDirty.set(new Set());
      this.scoreRejected.set(new Map());
      this.guestsConfirmed.set(new Set());
      this.guestWarnings.set(new Map());
      this.modes.clear();
    }
    this.owner = this.deps.currentUser?.();
    this.sessionId.set(sessionId);
    this.loading.set(true);
    this.loadError.set(null);
    this.deps.api.sheet(sessionId).subscribe({
      next: (sheet) => {
        if (this.sessionId() !== sessionId) return; // another sheet was opened meanwhile
        this.sheet.set(sheet);
        this.marks.set(Object.fromEntries(sheet.rows.map((r) => [r.studentId, r.status])));
        this.scores.set(Object.fromEntries(sheet.rows.map((r) => [r.studentId, rowMarks(r)])));
        this.onServer = new Set(sheet.rows.filter((r) => r.status).map((r) => r.studentId));
        this.dirty.set(new Set());
        this.modes.clear();
        this.scoreDirty.set(new Set());
        this.scoreRejected.set(new Map());
        this.rejected.set(new Map());
        this.loading.set(false);
      },
      error: (e) => {
        if (this.sessionId() !== sessionId) return;
        this.loadError.set(e);
        this.loading.set(false);
      },
    });
  }

  status(studentId: number): AttendanceStatus | null {
    return this.marks()[studentId] ?? null;
  }

  /** An explicit status (a tap, keys 1-4): replaces whatever is stored (`set`). */
  mark(studentId: number, status: AttendanceStatus) {
    this.apply([[studentId, status, 'set']]);
  }

  /** A row's score in a box (null = none). */
  score(studentId: number, field: MarkField): number | null {
    return this.scores()[studentId]?.[SCORE[field]] ?? null;
  }

  /** The maximum a box shows: the row's own while it has a score (copied when first saved), else the center default. */
  scoreMax(studentId: number, field: MarkField): number {
    const x = this.scores()[studentId];
    return x?.[SCORE[field]] != null && x[MAX[field]] != null ? x[MAX[field]]! : this.marksSettings()[field].max;
  }

  /** The row's boxes take a score: present or late, or not marked yet (typing marks it present / late). */
  canScore(studentId: number): boolean {
    const status = this.marks()[studentId];
    return !this.rejected().has(studentId) && (!status || MARKED_STATUSES.has(status));
  }

  /**
   * A score typed in a box (null clears it). On a row not marked yet the student is checked in first (present, or late
   * after startsAt + lateAfterMin: the scan rule); absent / excused rows take no score (their boxes are disabled).
   * Saved by the same autosave as the statuses, sending only the boxes changed here. Returns whether it was taken.
   */
  setScore(studentId: number, field: MarkField, value: number | null, now: Date = new Date()): boolean {
    if (this.disposed || !this.canScore(studentId) || !this.marksSettings()[field].enabled) return false;
    if (value !== null && !this.marks()[studentId]) this.apply([[studentId, this.isLate(now) ? 'late' : 'present', 'checkIn']]);
    const current = this.scores()[studentId] ?? NO_MARKS;
    if (current[SCORE[field]] === value) return true;
    const next: RowMarks = { ...current, [SCORE[field]]: value };
    if (value === null) next[MAX[field]] = null;
    this.scores.update((all) => ({ ...all, [studentId]: next }));
    const key = scoreKey(studentId, field);
    this.scoreDirty.update((set) => new Set(set).add(key));
    if (this.scoreRejected().has(key)) this.scoreRejected.update((map) => withoutKeys(map, [key]));
    this.changed();
    return true;
  }

  /**
   * «الكل حاضر»: everyone not already late/excused becomes present — an unmarked row as a check-in (`checkIn`: a mark
   * stored meanwhile by the reception is kept), an absent one explicitly (`set`).
   */
  markAllPresent() {
    const m = this.marks();
    const d = this.display();
    // a student who attended this lesson in another group is not in this room: left covered
    this.apply(this.rows().filter((r) => m[r.studentId] !== 'late' && m[r.studentId] !== 'excused' && d[r.studentId] !== 'covered')
      .map((r): Change => [r.studentId, 'present', m[r.studentId] === 'absent' ? 'set' : 'checkIn']));
  }

  /**
   * «الباقون غائبون»: every unmarked student becomes absent — except those who attended this lesson in another group —
   * only where nobody marked them meanwhile (`ifUnmarked`: a check-in at the reception since the sheet was opened stays).
   */
  markRestAbsent() {
    const m = this.marks();
    const d = this.display();
    this.apply(this.rows().filter((r) => !m[r.studentId] && d[r.studentId] !== 'covered').map((r): Change => [r.studentId, 'absent', 'ifUnmarked']));
  }

  /**
   * Save the session's lesson number (null clears it) and, when given, its title; the sheet then takes the new number,
   * the suggestion and the coverage (rows covered by another group's session of this lesson). Rejects with the HTTP error.
   */
  async saveLesson(lessonNo: number | null, topic?: string | null): Promise<void> {
    const sessionId = this.sessionId();
    if (!sessionId || this.disposed) return;
    const res = await firstValueFrom(this.deps.api.setLesson(sessionId, topic === undefined ? { lessonNo } : { lessonNo, topic }));
    if (this.sessionId() === sessionId) this.applyLesson(res);
  }

  private applyLesson(res: SessionLessonResponse) {
    const sheet = this.sheet();
    if (!sheet) return;
    const covered = new Map(res.coverage.map((c) => [c.studentId, c.coveredBy]));
    this.sheet.set({
      ...sheet,
      session: { ...sheet.session, lessonNo: res.lessonNo, topic: res.topic, suggestedLessonNo: res.suggestedLessonNo },
      rows: sheet.rows.map((r) => (r.guest ? r : { ...r, coveredBy: covered.get(r.studentId) ?? null })),
    });
  }

  /**
   * Scanner / typed code → present, or late after startsAt + lateAfterMin. Returns null when the code is not on the
   * sheet — or its row was rejected by the server: the caller then runs the guest check for it again.
   */
  scan(raw: string, now: Date = new Date()): ScanResult | null {
    // the code as typed first (an imported code may hold Arabic letters: «أ15»), then as a scanner on the Arabic layout
    // typed it («ٍلإ00001» for ST00001)
    const codes = scanCodeForms(raw).map((c) => c.toLowerCase());
    if (!codes.length) return null;
    const rows = this.rows();
    const row = codes.map((code) => rows.find((r) => r.code?.toLowerCase() === code)).find((r) => !!r);
    if (!row || this.rejected().has(row.studentId)) return null;
    return this.checkIn(row, now);
  }

  /**
   * A student after the guest check: a guest (`row.guest`, confirmed by the user) or a member the loaded sheet did not
   * list yet. Appended to the roster (an existing row — e.g. one rejected as guest_unconfirmed — becomes a guest row) and
   * checked in like a scan (present, or late).
   */
  addGuest(row: AttendanceSheetRow, warnings: readonly GuestWarningCode[] = [], now: Date = new Date()): ScanResult | null {
    const sheet = this.sheet();
    if (!sheet || this.disposed) return null;
    const existing = sheet.rows.find((r) => r.studentId === row.studentId);
    const target = existing && row.guest && !existing.guest ? { ...existing, guest: true } : (existing ?? row);
    if (target !== existing) {
      this.sheet.set({ ...sheet, rows: existing ? sheet.rows.map((r) => (r === existing ? target : r)) : [...sheet.rows, target] });
    }
    if (row.guest) {
      this.guestsConfirmed.update((set) => new Set(set).add(row.studentId));
      this.guestWarnings.update((map) => new Map(map).set(row.studentId, [...warnings]));
    }
    if (this.rejected().has(row.studentId)) this.rejected.update((map) => withoutKeys(map, [row.studentId]));
    return this.checkIn(target, now);
  }

  /** A guest row whose mark has never reached the server (added here, not sent yet, or refused): removable locally. */
  isUnsavedGuest(studentId: number): boolean {
    const row = this.rows().find((r) => r.studentId === studentId);
    return !!row?.guest && !this.onServer.has(studentId) && !this.inFlightIds.has(studentId) && !this.removing.has(studentId);
  }

  /**
   * Take an unsaved guest off the sheet, here only (nothing to tell the server): the row, its mark and every trace of
   * it (dirty, guestsConfirmed, warnings, rejected flag). Returns false when the guest is not an unsaved one.
   */
  removeUnsavedGuest(studentId: number): boolean {
    if (!this.isUnsavedGuest(studentId)) return false;
    this.dropRow(studentId);
    return true;
  }

  /**
   * Take a guest whose mark is on the server off the sheet: pending marks are saved first (without this guest) and a
   * save in flight is waited for (it may carry the guest's mark), then DELETE; the row goes once the server agrees.
   * Rejects with the HTTP error (the row stays, and its mark is saved again if it changed meanwhile).
   */
  async removeSavedGuest(studentId: number): Promise<void> {
    const sessionId = this.sessionId();
    if (!sessionId || this.disposed) return;
    this.removing.add(studentId);
    try {
      if (this.pendingIds().size) this.saveNow();
      await this.idle();
      await firstValueFrom(this.deps.api.removeGuest(sessionId, studentId), { defaultValue: null });
      if (this.sessionId() === sessionId) this.dropRow(studentId);
    } catch (e) {
      if (this.sessionId() === sessionId && this.marks()[studentId]) {
        // whatever its row shows is saved again (a change made just before may have been skipped while removing)
        this.dirty.update((d) => new Set(d).add(studentId));
        this.schedule(AUTOSAVE_MS);
      }
      throw e;
    } finally {
      this.removing.delete(studentId);
    }
  }

  /** Resolves once no save is in flight. */
  private async idle(): Promise<void> {
    while (this.inFlight) await this.inFlight;
  }

  private dropRow(studentId: number) {
    const sheet = this.sheet();
    if (sheet) this.sheet.set({ ...sheet, rows: sheet.rows.filter((r) => r.studentId !== studentId) });
    const { [studentId]: _gone, ...marks } = this.marks();
    this.marks.set(marks);
    if (this.dirty().has(studentId)) this.dirty.set(new Set([...this.dirty()].filter((id) => id !== studentId)));
    if (this.guestsConfirmed().has(studentId)) this.guestsConfirmed.update((set) => new Set([...set].filter((id) => id !== studentId)));
    if (this.guestWarnings().has(studentId)) this.guestWarnings.update((map) => withoutKeys(map, [studentId]));
    if (this.rejected().has(studentId)) this.rejected.update((map) => withoutKeys(map, [studentId]));
    this.dropScores([studentId]);
    this.onServer.delete(studentId);
    this.modes.delete(studentId);
  }

  /** Forget the students' scores here (and their unsaved / refused boxes). */
  private dropScores(ids: readonly number[]) {
    const keys = ids.flatMap((id) => MARK_FIELDS.map((f) => scoreKey(id, f)));
    if (ids.some((id) => this.scores()[id])) {
      this.scores.update((all) => {
        const next = { ...all };
        for (const id of ids) delete next[id];
        return next;
      });
    }
    if (keys.some((k) => this.scoreDirty().has(k))) this.scoreDirty.update((set) => new Set([...set].filter((k) => !keys.includes(k))));
    if (keys.some((k) => this.scoreRejected().has(k))) this.scoreRejected.update((map) => withoutKeys(map, keys));
  }

  private checkIn(row: AttendanceSheetRow, now: Date): ScanResult {
    const status = this.isLate(now) ? 'late' : 'present';
    const current = this.status(row.studentId);
    // a second scan never downgrades an existing present/late/excused mark
    if (current && current !== 'absent') return { row, status: current, repeated: true };
    this.apply([[row.studentId, status, 'checkIn']]);
    return { row, status, repeated: false };
  }

  isLate(now: Date = new Date()): boolean {
    const s = this.sheet()?.session;
    if (!s?.startsAt) return false;
    const starts = new Date(s.startsAt).getTime();
    return Number.isFinite(starts) && now.getTime() > starts + (s.lateAfterMin ?? 0) * 60_000;
  }

  /** Something changed: clear the error state and (re)start the autosave countdown. */
  private changed() {
    this.saveError.set(null);
    this.retrying.set(false);
    this.halted = false;
    this.attempt = 0;
    this.schedule(AUTOSAVE_MS);
  }

  /** Save immediately (also used by the «حفظ الآن» / retry buttons). */
  saveNow() {
    if (this.disposed) return;
    this.clearTimer();
    this.halted = false;
    this.attempt = 0;
    this.save();
  }

  /** The sheet is going away (page destroyed / signed out): send pending marks once, then never touch the network again. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTimer();
    this.retrying.set(false);
    // a save in flight sends what changed meanwhile when it completes; a permanent failure is not resent
    if (!this.saving() && !this.halted) this.flush(this.sessionId());
  }

  private apply(changes: readonly Change[]) {
    if (!changes.length || this.disposed) return;
    const next = { ...this.marks() };
    const dirty = new Set(this.dirty());
    const rejected = this.rejected();
    const unscored: number[] = [];
    for (const [id, status, mode] of changes) {
      // the server did not take this student's mark: it would only be refused again
      if (next[id] === status || rejected.has(id)) continue;
      next[id] = status;
      dirty.add(id);
      this.modes.set(id, mode);
      // absent / excused rows hold no marks: the server clears them with the status, so nothing to send for them
      if (!MARKED_STATUSES.has(status)) unscored.push(id);
    }
    this.marks.set(next);
    this.dirty.set(dirty);
    if (unscored.length) this.clearScores(unscored);
    this.changed();
  }

  /** Empty the students' boxes here (their unsaved / refused boxes too); the server does the same with the status. */
  private clearScores(ids: readonly number[]) {
    const scores = this.scores();
    if (ids.some((id) => scores[id] && (scores[id].recitationScore !== null || scores[id].homeworkScore !== null))) {
      this.scores.update((all) => {
        const next = { ...all };
        for (const id of ids) if (next[id]) next[id] = { ...NO_MARKS };
        return next;
      });
    }
    const keys = ids.flatMap((id) => MARK_FIELDS.map((f) => scoreKey(id, f)));
    if (keys.some((k) => this.scoreDirty().has(k))) this.scoreDirty.update((set) => new Set([...set].filter((k) => !keys.includes(k))));
    if (keys.some((k) => this.scoreRejected().has(k))) this.scoreRejected.update((map) => withoutKeys(map, keys));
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

  private resetSaveState() {
    this.clearTimer();
    this.savedOnce.set(false);
    this.saveError.set(null);
    this.retrying.set(false);
    this.halted = false;
    this.attempt = 0;
  }

  /** Signed out, or another user signed in on this tab: these marks must not be sent with their session. */
  private ownerChanged(): boolean {
    return !!this.deps.currentUser && this.deps.currentUser() !== this.owner;
  }

  /** One last save without retries (sheet switched or closed). */
  private flush(sessionId: number | null) {
    if (!sessionId || !this.pendingIds().size || this.saving() || this.ownerChanged()) return;
    this.send(sessionId, true);
  }

  private save() {
    if (this.disposed) return;
    const sessionId = this.sessionId();
    if (!sessionId || !this.pendingIds().size) return;
    if (this.ownerChanged()) {
      this.clearTimer();
      this.retrying.set(false);
      return;
    }
    if (this.saving()) {
      // a save is in flight: try again once it is done
      this.schedule(AUTOSAVE_MS);
      return;
    }
    this.send(sessionId, false);
  }

  private send(sessionId: number, final: boolean) {
    const sent = { ...this.marks() };
    const statusDirty = this.dirty();
    // only the score boxes changed here (omitted = keep the server's value), of students sent with a status
    const sentScores = new Map<string, number | null>();
    for (const key of this.scoreDirty()) {
      const [id, field] = parseScoreKey(key);
      if (sent[id] && !this.removing.has(id)) sentScores.set(key, this.score(id, field));
    }
    const withScores = (m: AttendanceMark): AttendanceMark => {
      const out: AttendanceMark = { ...m };
      for (const field of MARK_FIELDS) {
        const key = scoreKey(m.studentId, field);
        if (sentScores.has(key)) out[field] = sentScores.get(key)!;
      }
      return out;
    };
    // only the rows changed here since the last save or load: a status changed (dirty) or a score box changed (sent with
    // the row's current status). A row nobody touched here is never sent: its loaded status may be stale (another device
    // marked the student present and typed a score since), and re-sending it would put it back and clear those marks.
    const pending = this.pendingIds();
    // the note is never sent (omitted = the server keeps the stored one: the sheet's copy may be stale)
    const marks = Object.entries(sent)
      .filter((e): e is [string, AttendanceStatus] => !!e[1] && pending.has(Number(e[0])) && !this.removing.has(Number(e[0])))
      .map(([key, status]) => {
        const id = Number(key);
        // a row sent for its scores only never changes the stored status
        const mode: AttendanceWriteMode = statusDirty.has(id) ? (this.modes.get(id) ?? 'set') : 'ifUnmarked';
        return withScores({ studentId: id, status, mode });
      });
    const guests = [...this.guestsConfirmed()].filter((id) => !this.removing.has(id));
    const body: SaveAttendanceRequest = guests.length ? { marks, guestsConfirmed: guests } : { marks };
    this.saving.set(true);
    this.saveError.set(null);
    this.retrying.set(false);
    this.inFlightIds = new Set(marks.map((m) => m.studentId));
    let answered!: () => void;
    const inFlight = new Promise<void>((resolve) => (answered = resolve));
    this.inFlight = inFlight;
    const done = () => {
      if (this.inFlight === inFlight) {
        this.inFlight = null;
        this.inFlightIds = new Set();
      }
      answered();
    };
    this.deps.api.save(sessionId, body).subscribe({
      next: (res) => {
        this.saving.set(false);
        if (this.sessionId() !== sessionId) return done(); // a flush for a sheet we already left
        this.savedOnce.set(true);
        this.attempt = 0;
        const refused = res?.rejected ?? [];
        const refusedIds = new Set(refused.map((r) => r.studentId));
        for (const m of marks) if (!refusedIds.has(m.studentId)) this.onServer.add(m.studentId);
        done();
        if (refused.length) this.dropRejected(refused);
        // only clear what was actually sent; marks changed meanwhile stay dirty and are re-sent
        const current = this.marks();
        const sentIds = new Set(marks.map((m) => m.studentId));
        const remaining = new Set([...this.dirty()].filter((id) => !sentIds.has(id) || current[id] !== sent[id]));
        this.dirty.set(remaining);
        for (const id of sentIds) if (!remaining.has(id)) this.modes.delete(id);
        const kept = this.applyKept(res?.kept ?? [], sent);
        this.applySavedScores(sentScores, res?.savedMarks ?? [], res?.marksRejected ?? []);
        // kept as absent / excused: the row holds no marks on the server
        const unscored = kept.filter((k) => !MARKED_STATUSES.has(k.status) && current[k.studentId] === sent[k.studentId]).map((k) => k.studentId);
        if (unscored.length) this.clearScores(unscored);
        if (!this.pendingIds().size || final) return;
        if (this.disposed) this.flush(sessionId);
        else this.schedule(AUTOSAVE_MS);
      },
      error: (e) => {
        this.saving.set(false);
        done();
        if (this.sessionId() !== sessionId) {
          this.deps.onSaveFailed?.(e);
          return;
        }
        this.saveError.set(e);
        if (apiErrorCode(e) === 'session_cancelled') this.markCancelled();
        if (!final && !this.disposed && isTransientSaveError(e)) {
          // flaky connection at the door: retry quietly with back-off; any new mark also re-triggers a save
          this.attempt++;
          this.retrying.set(true);
          this.schedule(retryDelay(this.attempt));
          return;
        }
        // permanent (or nobody left to retry): stop and tell the user
        this.halted = true;
        this.clearTimer();
        this.deps.onSaveFailed?.(e);
      },
    });
  }

  /**
   * Marks the server did not write because of their mode (another device marked the student since the sheet was
   * loaded): a row not changed here since the save went out shows the stored status (and note, check-in time); a row
   * changed meanwhile keeps the new change, which is sent next. The user is told about the rows whose status changed.
   */
  private applyKept(kept: readonly KeptMark[], sent: Readonly<Record<number, AttendanceStatus | null>>): readonly KeptMark[] {
    if (!kept.length) return kept;
    const current = this.marks();
    const onSheet = new Map(this.rows().map((r) => [r.studentId, r]));
    const take = kept.filter((k) => onSheet.has(k.studentId) && current[k.studentId] === sent[k.studentId]);
    for (const k of kept) this.onServer.add(k.studentId);
    if (!take.length) return kept;
    const byId = new Map(take.map((k) => [k.studentId, k]));
    const changed = take.filter((k) => k.status !== sent[k.studentId]);
    this.marks.set({ ...current, ...Object.fromEntries(take.map((k) => [k.studentId, k.status])) });
    const sheet = this.sheet();
    if (sheet) {
      this.sheet.set({
        ...sheet,
        rows: sheet.rows.map((r) => {
          const k = byId.get(r.studentId);
          return k ? { ...r, status: k.status, note: k.note, checkInAt: k.checkInAt } : r;
        }),
      });
    }
    if (changed.length) this.deps.onKept?.(changed, changed.map((k) => onSheet.get(k.studentId)!));
    return kept;
  }

  /**
   * A save's answer for the score boxes: the boxes sent and not changed since are saved (no longer dirty); refused ones
   * take the server's value back and say why; every box not being edited here takes the server's stored marks
   * (`savedMarks`: the maximum copied on the first write, another device's scores).
   */
  private applySavedScores(sentScores: ReadonlyMap<string, number | null>, saved: readonly SavedSessionMarks[], refused: readonly MarkRejected[]) {
    const stillDirty = new Set([...this.scoreDirty()].filter((key) => {
      if (!sentScores.has(key)) return true;
      const [id, field] = parseScoreKey(key);
      return this.score(id, field) !== sentScores.get(key);
    }));
    this.scoreDirty.set(stillDirty);
    if (saved.length) {
      const onSheet = new Set(this.rows().map((r) => r.studentId));
      this.scores.update((all) => {
        const next = { ...all };
        const status = this.marks();
        for (const row of saved) {
          if (!onSheet.has(row.studentId)) continue;
          // marked absent / excused here since that save went out: the row holds no marks (the next save clears them on
          // the server), so an answer about the old present row must not put its scores back
          const now = status[row.studentId];
          if (now && !MARKED_STATUSES.has(now)) continue;
          const mine = { ...(next[row.studentId] ?? NO_MARKS) };
          for (const field of MARK_FIELDS) {
            if (stillDirty.has(scoreKey(row.studentId, field))) continue;
            mine[SCORE[field]] = row[SCORE[field]];
            mine[MAX[field]] = row[MAX[field]];
          }
          next[row.studentId] = mine;
        }
        return next;
      });
    }
    if (!refused.length) return;
    this.scoreRejected.update((map) => {
      const next = new Map(map);
      for (const r of refused) if (!stillDirty.has(scoreKey(r.studentId, r.field))) next.set(scoreKey(r.studentId, r.field), r.code);
      return next;
    });
    const ids = new Set(refused.map((r) => r.studentId));
    this.deps.onMarksRejected?.(refused, this.rows().filter((r) => ids.has(r.studentId)));
  }

  /**
   * The server saved everything but these marks: drop them (they are not on the server) and flag their rows. A guest
   * that was refused (archived / inactive) is no longer a confirmed guest.
   */
  private dropRejected(refused: readonly RejectedMark[]) {
    const ids = refused.map((r) => r.studentId);
    const marks = { ...this.marks() };
    for (const id of ids) {
      marks[id] = null;
      this.modes.delete(id);
    }
    this.marks.set(marks);
    this.dirty.set(new Set([...this.dirty()].filter((id) => !ids.includes(id))));
    this.clearScores(ids);
    this.rejected.update((map) => {
      const next = new Map(map);
      for (const r of refused) next.set(r.studentId, r.code);
      return next;
    });
    if (ids.some((id) => this.guestsConfirmed().has(id))) {
      this.guestsConfirmed.update((set) => new Set([...set].filter((id) => !ids.includes(id))));
    }
    this.deps.onRejected?.(refused, this.rows().filter((r) => ids.includes(r.studentId)));
  }

  /** The server says the session was cancelled after the sheet was loaded: show it as cancelled. */
  private markCancelled() {
    const sheet = this.sheet();
    if (sheet && sheet.session.state !== 'cancelled') this.sheet.set({ ...sheet, session: { ...sheet.session, state: 'cancelled' } });
  }
}

/** Bidi controls and zero-width characters (copied from the screen or added by some scanners). */
const INVISIBLE_RE = /[\u200b-\u200f\u061c\u202a-\u202e\u2066-\u2069\ufeff]/g;

/**
 * The forms a scanned or typed code is looked up by, in order: as typed (Latin digits, invisible marks dropped) — an
 * imported code may hold Arabic letters («أ15») — then, when different, as the keys a scanner pressed on the Arabic
 * layout (normalizeScanText: «ٍلإ00001» → ST00001). Empty when there is nothing to look up.
 */
export function scanCodeForms(raw: string | null | undefined): string[] {
  const typed = toLatinDigits(String(raw ?? '')).replace(INVISIBLE_RE, '').trim();
  const scanned = normalizeScanText(raw);
  return [...new Set([typed, scanned].filter((c) => !!c))];
}

/** One status change and how it is to be written. */
type Change = readonly [studentId: number, status: AttendanceStatus, mode: AttendanceWriteMode];

function withoutKeys<K, V>(map: ReadonlyMap<K, V>, keys: readonly K[]): ReadonlyMap<K, V> {
  const next = new Map(map);
  for (const k of keys) next.delete(k);
  return next;
}
