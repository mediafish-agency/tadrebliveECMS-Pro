import { signal } from '@angular/core';
import type { Observable } from 'rxjs';
import { normalizeScanText, type KioskCheckInResult, type KioskReason } from '@ecms/shared';
import type { BeepKind } from './beep';

/** How long a result stays on the self check-in screen before it shows «امسح بطاقتك» again. */
export const KIOSK_RESULT_MS = 4000;
/** The same card scanned again within this time (a double read) is not sent twice. */
export const KIOSK_REPEAT_MS = 3000;
/** Scans waiting while one is sent (a queue of students); more are dropped. */
export const KIOSK_QUEUE_MAX = 10;

/**
 * What the screen shows: the greeting (`ok`: checked in now; `already`: present or late already), why the student
 * should see the desk (a KioskReason — an excused student included), or `error` (no connection, the server refused:
 * scan again).
 */
export type KioskView =
  | { kind: 'ok' | 'already'; firstName: string; groupName: string; subject: string | null; startTime: string; status: 'present' | 'late' }
  | { kind: KioskReason }
  | { kind: 'error' };

export interface KioskStateDeps {
  checkIn: (code: string) => Observable<KioskCheckInResult>;
  beep?: (kind: BeepKind) => void;
  now?: () => number;
}

/**
 * The self check-in device «جهاز الحضور الذاتي» (no DI; unit-tested in kiosk.state.spec.ts): each scan is sent once
 * (scans that arrive meanwhile wait in a queue, in order), its answer shows for KIOSK_RESULT_MS, then the screen goes
 * back to «امسح بطاقتك». A network failure says so (`offline`) and asks the student to scan again — never a retry on
 * its own, so nothing is checked in behind the student's back. Only the whitelisted greeting is ever kept.
 */
export class KioskState {
  readonly view = signal<KioskView | null>(null);
  readonly busy = signal(false);
  /** the last request could not reach the server */
  readonly offline = signal(false);

  private readonly queue: string[] = [];
  private resetTimer: ReturnType<typeof setTimeout> | null = null;
  private last: { code: string; at: number } | null = null;
  private disposed = false;

  constructor(private readonly deps: KioskStateDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** A scan: the code as typed by the scanner (the Arabic layout is undone here and again on the server). */
  scan(raw: string): void {
    const code = normalizeScanText(raw);
    if (!code || this.disposed) return;
    const at = this.now();
    // the same card read twice in a row
    if (this.last && this.last.code.toLowerCase() === code.toLowerCase() && at - this.last.at < KIOSK_REPEAT_MS) return;
    this.last = { code, at };
    if (this.queue.length >= KIOSK_QUEUE_MAX) return;
    this.queue.push(code);
    this.next();
  }

  /** The network came back (the window's `online` event). */
  setOnline(online: boolean): void {
    this.offline.set(!online);
  }

  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.clearTimer();
  }

  private next(): void {
    if (this.busy() || this.disposed) return;
    const code = this.queue.shift();
    if (!code) return;
    this.busy.set(true);
    this.deps.checkIn(code).subscribe({
      next: (r) => {
        this.offline.set(false);
        this.show(toView(r));
      },
      error: (e) => {
        const status = (e as { status?: unknown } | null)?.status;
        if (status === 0) this.offline.set(true);
        this.show({ kind: 'error' });
      },
      complete: () => undefined,
    }).add(() => {
      this.busy.set(false);
      this.next();
    });
  }

  private show(v: KioskView): void {
    if (this.disposed) return;
    this.view.set(v);
    this.deps.beep?.(v.kind === 'ok' ? (v.status === 'late' ? 'warn' : 'success') : v.kind === 'already' ? 'warn' : 'error');
    this.clearTimer();
    this.resetTimer = setTimeout(() => {
      this.resetTimer = null;
      this.view.set(null);
    }, KIOSK_RESULT_MS);
  }

  private clearTimer(): void {
    if (this.resetTimer) clearTimeout(this.resetTimer);
    this.resetTimer = null;
  }
}

/** The server's answer → what the screen shows (whitelisted fields only: never anything else it might carry). */
export function toView(r: KioskCheckInResult): KioskView {
  if (!r.ok) return { kind: r.reason };
  return {
    kind: r.result === 'already' ? 'already' : 'ok',
    firstName: r.firstName, groupName: r.groupName, subject: r.subject, startTime: r.startTime, status: r.status,
  };
}
