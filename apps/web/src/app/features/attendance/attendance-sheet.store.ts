import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { toLatinDigits, type AttendanceSheet, type AttendanceSheetRow, type AttendanceStatus } from '@ecms/shared';
import { AttendanceApi } from './attendance-api';

export const STATUS_ORDER: readonly AttendanceStatus[] = ['present', 'late', 'excused', 'absent'] as const;
const AUTOSAVE_MS = 1000;
const RETRY_MS = 5000;

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface ScanResult {
  row: AttendanceSheetRow;
  status: AttendanceStatus;
  /** the student was already marked with this status */
  repeated: boolean;
}

/**
 * State of one attendance sheet: marks per student, dirty tracking and a debounced (1 s) batched autosave
 * of ALL marks (PUT /api/sessions/:id/attendance). Provided per sheet page.
 */
@Injectable()
export class AttendanceSheetStore {
  private api = inject(AttendanceApi);

  readonly sessionId = signal<number | null>(null);
  readonly sheet = signal<AttendanceSheet | null>(null);
  readonly loading = signal(false);
  readonly loadError = signal<unknown>(null);

  readonly marks = signal<Readonly<Record<number, AttendanceStatus | null>>>({});
  readonly dirty = signal<ReadonlySet<number>>(new Set());
  readonly saving = signal(false);
  readonly saveError = signal<unknown>(null);
  readonly savedOnce = signal(false);

  private timer: ReturnType<typeof setTimeout> | null = null;

  readonly rows = computed(() => this.sheet()?.rows ?? []);
  readonly counts = computed(() => {
    const c: Record<AttendanceStatus | 'unmarked', number> = { present: 0, late: 0, excused: 0, absent: 0, unmarked: 0 };
    const m = this.marks();
    for (const r of this.rows()) c[m[r.studentId] ?? 'unmarked']++;
    return c;
  });
  readonly dirtyCount = computed(() => this.dirty().size);
  readonly state = computed<SaveState>(() => {
    if (this.saving()) return 'saving';
    if (this.saveError()) return 'error';
    if (this.dirty().size) return 'dirty';
    return this.savedOnce() ? 'saved' : 'idle';
  });

  constructor() {
    // leaving the page with pending marks: send them right away (fire-and-forget)
    inject(DestroyRef).onDestroy(() => {
      if (this.timer) clearTimeout(this.timer);
      if (this.dirty().size && !this.saving()) this.save();
    });
  }

  load(sessionId: number) {
    this.sessionId.set(sessionId);
    this.loading.set(true);
    this.loadError.set(null);
    this.api.sheet(sessionId).subscribe({
      next: (sheet) => {
        this.sheet.set(sheet);
        this.marks.set(Object.fromEntries(sheet.rows.map((r) => [r.studentId, r.status])));
        this.dirty.set(new Set());
        this.loading.set(false);
      },
      error: (e) => {
        this.loadError.set(e);
        this.loading.set(false);
      },
    });
  }

  status(studentId: number): AttendanceStatus | null {
    return this.marks()[studentId] ?? null;
  }

  mark(studentId: number, status: AttendanceStatus) {
    this.apply([[studentId, status]]);
  }

  /** «الكل حاضر»: everyone not already late/excused becomes present. */
  markAllPresent() {
    const m = this.marks();
    this.apply(this.rows().filter((r) => m[r.studentId] !== 'late' && m[r.studentId] !== 'excused').map((r) => [r.studentId, 'present']));
  }

  /** «الباقي غايب»: every unmarked student becomes absent. */
  markRestAbsent() {
    const m = this.marks();
    this.apply(this.rows().filter((r) => !m[r.studentId]).map((r) => [r.studentId, 'absent']));
  }

  /** Scanner / typed code → present, or late after startsAt + lateAfterMin. Returns null when the code is not on the sheet. */
  scan(raw: string, now: Date = new Date()): ScanResult | null {
    const code = toLatinDigits(raw).trim().toLowerCase();
    if (!code) return null;
    const row = this.rows().find((r) => r.code?.toLowerCase() === code);
    if (!row) return null;
    const status = this.isLate(now) ? 'late' : 'present';
    const current = this.status(row.studentId);
    // a second scan never downgrades an existing present/late/excused mark
    if (current && current !== 'absent') return { row, status: current, repeated: true };
    this.mark(row.studentId, status);
    return { row, status, repeated: false };
  }

  isLate(now: Date = new Date()): boolean {
    const s = this.sheet()?.session;
    if (!s?.startsAt) return false;
    const starts = new Date(s.startsAt).getTime();
    return Number.isFinite(starts) && now.getTime() > starts + (s.lateAfterMin ?? 0) * 60_000;
  }

  /** Save immediately (also used by the «احفظ دلوقتي» / retry buttons). */
  saveNow() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.save();
  }

  private apply(changes: [number, AttendanceStatus][]) {
    if (!changes.length) return;
    const next = { ...this.marks() };
    const dirty = new Set(this.dirty());
    for (const [id, status] of changes) {
      if (next[id] === status) continue;
      next[id] = status;
      dirty.add(id);
    }
    this.marks.set(next);
    this.dirty.set(dirty);
    this.saveError.set(null);
    this.schedule();
  }

  private schedule(delay = AUTOSAVE_MS) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save();
    }, delay);
  }

  private save() {
    const sessionId = this.sessionId();
    if (!sessionId || !this.dirty().size) return;
    if (this.saving()) {
      // a save is in flight: try again once it is done
      this.schedule();
      return;
    }
    const sent = { ...this.marks() };
    const notes = new Map(this.rows().map((r) => [r.studentId, r.note]));
    const marks = Object.entries(sent)
      .filter((e): e is [string, AttendanceStatus] => !!e[1])
      .map(([id, status]) => ({ studentId: Number(id), status, note: notes.get(Number(id)) ?? null }));
    this.saving.set(true);
    this.saveError.set(null);
    this.api.save(sessionId, { marks }).subscribe({
      next: () => {
        this.saving.set(false);
        this.savedOnce.set(true);
        // only clear what was actually sent; marks changed meanwhile stay dirty and are re-sent
        const current = this.marks();
        const remaining = new Set([...this.dirty()].filter((id) => current[id] !== sent[id]));
        this.dirty.set(remaining);
        if (remaining.size) this.schedule();
      },
      error: (e) => {
        this.saving.set(false);
        this.saveError.set(e);
        // flaky connection at the door: retry quietly; any new mark also re-triggers a save
        this.schedule(RETRY_MS);
      },
    });
  }
}
